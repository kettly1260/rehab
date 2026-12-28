// @ts-nocheck
(function () {
    if (window.dataPlanAi) return;

    const planRequests = new WeakMap();
    const previewOwners = new WeakMap();
    // A prepared edit owns one plan/adjustment batch until durable ACK. Retrying
    // must not re-run the business transformation or consume a newer preview.
    const preparedPlanSaves = new WeakMap();
    const planWritable = data => data._readyState === 'ready' && !data._dbWriteBlocked && !data._storage?.blocked;
    const planReceipt = data => JSON.stringify([data.db.dailyPlans || [], data.db.planAdjustments || []]);
    const samePrepared = (data, entry) => data.db === entry.db && planReceipt(data) === entry.receipt;
    function preparedPlanNotice(data, entry, message) {
        if (entry.owns()) entry.issue?.(message);
        window.toast?.show?.(message, 'error', 6200);
    }

    async function persistPreparedPlan(data, entry) {
        if (entry.saving) return;
        if (!planWritable(data) || !samePrepared(data, entry) || !entry.owns()) {
            preparedPlanNotice(data, entry, '已有待确认的计划保存，请刷新核对草稿，勿重复创建计划。');
            return;
        }
        entry.saving = true;
        const button = entry.button;
        if (button) {
            button.disabled = true;
            button.textContent = '保存中…';
            button.setAttribute?.('aria-busy', 'true');
            // Preserve the submitted controls until this exact receipt is resolved.
            for (const el of button.closest?.('.md-modal')?.querySelectorAll?.(entry.controls) || []) {
                if (el !== button) el.disabled = true;
            }
        }
        try {
            data.save({ render: false });
            await data.flush();
            if (!planWritable(data) || data._dbDirty || data._persisting || !samePrepared(data, entry)) {
                throw new Error('计划保存状态有变化，请刷新核对。');
            }
            preparedPlanSaves.delete(data);
            try { entry.finish(entry.owns()); }
            catch (error) {
                window.errorBus?.report?.('plan.confirm-ui', error);
                window.toast?.show?.('训练计划已保存，界面更新失败，请刷新查看。', 'warn');
            }
        } catch (error) {
            const retryable = planWritable(data) && samePrepared(data, entry) && entry.owns();
            if (button && entry.owns()) {
                button.textContent = retryable ? '重试保存' : '刷新核对';
                button.disabled = !retryable;
            }
            preparedPlanNotice(data, entry, retryable
                ? '训练计划尚未确认保存，草稿已保留，请重试保存。'
                : '计划保存状态有变化，请刷新核对保留的草稿，勿重复创建。');
        } finally {
            entry.saving = false;
            button?.removeAttribute?.('aria-busy');
        }
    }

    // Shared by the AI confirmation and inline task editor. Both must prove
    // the same prepared plan receipt before reporting success.
    window.planPreparedSave = {
        writable: planWritable,
        current: data => preparedPlanSaves.get(data),
        retry: persistPreparedPlan,
        submit(data, options) {
            const entry = { ...options, db: data.db, receipt: planReceipt(data), saving: false };
            preparedPlanSaves.set(data, entry);
            return persistPreparedPlan(data, entry);
        }
    };

    function ownedPreview(data, modal) {
        const nav = window.navStack;
        const owner = previewOwners.get(modal);
        const state = window.history?.state;
        return modal?.isConnected && data._activeModalEl === modal && owner?.preview === nav?.top?.()
            && owner?.preview && !nav._suppress && state?.id === owner.preview.id
            && state.navIndex === nav.stack.length - 1 ? owner : null;
    }

    function closeSavedPlanPreview(data, button) {
        const nav = window.navStack;
        if (!nav?.close) {
            data.closePlanAiSheet();
            data._closeActiveModal?.();
            return;
        }
        const owner = ownedPreview(data, button?.closest?.('.md-modal'));
        if (!owner) return;
        const { preview, sheet } = owner;
        if (sheet?.type === 'modal' && sheet.id === 'planAiSheet' && nav.stack.at(-2) === sheet
            && document.getElementById?.('planAiSheet')?.classList.contains('hidden') === false) {
            nav.close('modal', sheet.id, () => preview.close() !== false && sheet.close() !== false);
        } else nav.requestClose('modal', preview.id);
    }

    function bodyValue(id) {
        return document.getElementById?.(id)?.value || '';
    }

    function clone(value) {
        return JSON.parse(JSON.stringify(value));
    }

    const planAiPure = window.planAiPure;
    const {
        VALID_MODES,
        readNumber,
        coerceAiSpec,
        normalizeAiCategory,
        normalizePlanTypes,
        parsePlanAiPayload: parsePlanAiPayloadPure,
        validatePlanAiPayload: validatePlanAiPayloadPure
    } = planAiPure;

    function truncate(text, max = 160) {
        const raw = String(text || '').trim();
        return raw.length > max ? `${raw.slice(0, max)}…` : raw;
    }

    const protectedPlanTask = window.planPolicy.isProtectedPlanTask;

    const isPlainObject = (value) => value && typeof value === 'object' && !Array.isArray(value);
    const hasSpecNum = (v) => v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v));
    const clampInt = (v) => Math.max(0, Math.round(Number(v)));

    function hasUserPlanMergeIntent(text = '') {
        const raw = String(text || '').trim();
        if (!raw) return false;
        return /(保留|继续|沿用|照旧|不要删|不删除|不要覆盖|不覆盖|顺延|延后|延期|推迟|挪到|移到|明天|下一次|下次)/.test(raw);
    }

    function stripPlanAiMeta(result) {
        if (!result || typeof result !== 'object') return result;
        const { meta, ...publicResult } = result;
        return publicResult;
    }

    function queryPlanAiPreview(selector) {
        if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return null;
        return document.querySelector(selector);
    }

    function queryPlanAiPreviewAll(selector) {
        if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return [];
        return Array.from(document.querySelectorAll(selector));
    }

    function formatPlanAiDateKey(date) {
        if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
        return [
            date.getFullYear(),
            String(date.getMonth() + 1).padStart(2, '0'),
            String(date.getDate()).padStart(2, '0')
        ].join('-');
    }

    function validCustomPlanDates(ctx, dates) {
        const today = String(ctx.logicalDateKey?.() || ctx.dateKey?.(new Date()) || '');
        const valid = key => typeof key === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(key) &&
            Number.isFinite(Date.parse(key + 'T00:00:00Z')) && new Date(key + 'T00:00:00Z').toISOString().slice(0, 10) === key;
        if (!valid(today) || !Array.isArray(dates) || !dates.length || dates.length > 7 ||
            dates.some((key, i) => !valid(key) || key < today || (i && Date.parse(key + 'T00:00:00Z') - Date.parse(dates[i - 1] + 'T00:00:00Z') !== 86400000))) return [];
        return dates.slice();
    }

    function planAiTargetDates(ctx, mode = 'today', options = {}) {
        const explicitDates = Array.isArray(options.targetDates)
            ? options.targetDates.map((date) => String(date || '').trim()).filter(Boolean)
            : [];
        if (explicitDates.length) return explicitDates.slice(0, mode === 'week' ? 7 : 1);
        const today = String(options.startDate || options.targetDate || ctx.logicalDateKey?.() || ctx.dateKey?.(new Date()) || new Date().toISOString().slice(0, 10));
        const start = ctx.dateFromKey?.(today) || new Date(`${today}T00:00:00`);
        const length = mode === 'week' ? 7 : 1;
        return Array.from({ length }, (_, index) => {
            const date = new Date(start);
            date.setDate(date.getDate() + index);
            return formatPlanAiDateKey(date);
        });
    }

    function planAiPreviewItemName(item = {}) {
        return String(item?.name || item?.canonicalName || item?.title || '').trim();
    }

    function planAiPreviewElementName(itemEl) {
        return String(itemEl?.querySelector?.('[data-preview-name]')?.value
            || itemEl?.getAttribute?.('data-original-name')
            || itemEl?.getAttribute?.('data-preview-canonical-name')
            || '').trim();
    }

    function planAiOutputBudget(slotCount, attempt = 0) {
        const base = Math.max(3600, 1400 + slotCount * 820);
        return Math.min(32000, attempt ? Math.ceil(base * 1.5) : base);
    }

    function planAiModelOutputBudget(taskId, routeOverride, budget) {
        const resolved = window.ai?.resolveTaskConfig?.(taskId, routeOverride);
        const model = window.ai?.models?.find?.((entry) => entry.profileId === resolved?.profileId && entry.id === resolved?.modelId);
        const known = Number(model?.maxOutputTokens || model?.outputTokenLimit);
        return Number.isFinite(known) && known > 0 ? Math.min(budget, Math.floor(known)) : budget;
    }

    function planAiCompletion(reason = '') {
        const value = String(reason || '').toLowerCase();
        if (['length', 'max_tokens', 'max_output_tokens', 'incomplete'].includes(value)) return 'truncated';
        if (['content_filter', 'refusal', 'safety', 'blocklist', 'prohibited_content', 'recitation', 'spii', 'blocked'].includes(value)) return 'blocked';
        return '';
    }

    function planAiValidationFeedback(errors = [], ctx) {
        const lines = new Set();
        for (const error of errors) {
            const message = String(error || '');
            if (message.startsWith('缺:')) {
                const slots = message.slice(2).split('、').map((slot) => slot.match(/^(\d{4}-\d{2}-\d{2})\/(rehab|cut|bulk|maintenance|custom)$/));
                for (const slot of slots.filter(Boolean)) lines.add('缺少 ' + slot[1] + ' 的' + (ctx.planTypeMeta?.(slot[2])?.label || slot[2]) + '计划');
            } else if (message.startsWith('超出要求')) lines.add('返回了不在本次选择范围内的日期或类型。');
            else if (message.startsWith('重复计划')) lines.add('同一天、同一种训练类型出现了重复计划。');
            else if (message.includes('缺少明确日期')) lines.add('部分计划未注明是哪一天。');
            else if (message.includes('缺少明确类型') || message.includes('未知类型')) lines.add('部分计划的训练类型不明确。');
            else if (message.includes('缺少可用动作')) lines.add('部分计划没有可用的训练动作。');
            else if (message.includes('不是有效 JSON')) lines.add('模型返回的计划格式不正确，无法安全读取。');
            else if (message.includes('.spec.') || message.includes('spec 缺失')) lines.add('部分动作的剂量、次数、时长或休息参数不完整。');
            else lines.add('部分内容不符合计划要求。');
        }
        const result = [...lines];
        return result.length > 8 ? [...result.slice(0, 8), '另有 ' + (result.length - 8) + ' 项计划要求尚未满足。'] : result;
    }

    function planAiRequestFeedback(error) {
        const status = Number(error?.status);
        if ([401, 403].includes(status) || error?.code === 'AI_CREDENTIALS_REQUIRED') return '当前供应商的登录凭据不可用，请检查设置。';
        if (status === 429) return '当前模型请求频繁或额度不足，请稍后重试或切换模型。';
        if ([400, 413, 422].includes(status)) return '当前模型未能处理计划请求，可减少一次生成的类型或换用其他模型。';
        if (status >= 500) return '模型服务暂时不可用，请稍后重试。';
        if (error?.code === 'AI_TIMEOUT') return '模型等待时间已用完，请重试或换用响应更快的模型。';
        if (error?.code === 'NETWORK_ERROR') return '无法连接当前模型服务，请检查网络或连接设置。';
        if (error?.code === 'AI_ROUTE_UNAVAILABLE' || error?.code === 'AI_MODEL_DISABLED') return '当前功能未选中可用模型，请重新选择。';
        if (error?.code === 'AI_MODEL_CAPABILITY_MISMATCH' || error?.code === 'AI_REASONING_UNSUPPORTED') return '当前模型不支持所选能力或思考设置，请调整模型设置。';
        if (String(error?.code || '').startsWith('SEARCH_')) return '未能取得本次要求的联网检索资料，请检查搜索设置后重试。';
        return '未收到可用的模型回复，请重试或切换模型。';
    }

    function buildPlanAiPayloadOptions(ctx, fallbackTypes = 'rehab', targetDate = '') {
        return {
            types: fallbackTypes,
            // The older salvage parser may extract only the first complete item(s) from a truncated payload.
            // Explicit creation targets must not accept that partial plan, even if the gateway omitted finish metadata.
            repairJson: targetDate ? null : (text) => window.planPolicy?.repairPlanAiJson?.(text),
            today: targetDate || ctx.logicalDateKey?.() || ctx.dateKey?.(new Date()) || '',
            titleForType: (type) => ctx.planTypeMeta?.(type)?.label || '训练计划',
            actionMetaForText: (text) => window.planPolicy?.actionMetaForName?.(text) || {},
            resolveActionChoice: ({ name, item, preferredChoiceId }) => resolvePlanActionChoiceForText(ctx, name, preferredChoiceId || item?.choiceId || item?.prescriptionActionId || '')
        };
    }

    function setText(id, text) {
        const el = document.getElementById?.(id);
        if (el) el.textContent = text;
    }

    function equipmentLabels(prefs = {}, options = []) {
        const custom = new Map((prefs.customEquipment || []).map((item) => [item.id, item.label]));
        const optionMap = new Map((options || []).map((item) => [item.id, item.label]));
        return (prefs.equipment || []).map((id) => optionMap.get(id) || custom.get(id) || id).filter(Boolean);
    }

    function splitTags(value = '') {
        return String(value || '').split(/[、,，\n]/).map((item) => item.trim()).filter(Boolean);
    }

    function inferBodyPart(value = '') {
        return window.actionTaxonomy?.inferBodyPart?.(value) || '';
    }

    function conditionKey(condition = {}) {
        return String(condition.id || `${condition.type || 'other'}:${condition.label || ''}:${condition.addedAt || ''}`).trim();
    }

    function normalizeCondition(condition = {}) {
        const label = String(condition.label || '').trim();
        return {
            id: conditionKey(condition),
            label,
            type: condition.type || 'other',
            severity: condition.severity || '',
            bodyPart: condition.bodyPart || inferBodyPart(`${label} ${(condition.avoid || []).join(' ')} ${condition.note || ''}`),
            avoid: Array.isArray(condition.avoid) ? condition.avoid : [],
            note: condition.note || ''
        };
    }

    function normalizeExamResult(exam = {}) {
        const item = String(exam.item || '').trim();
        const result = String(exam.result || '').trim();
        return {
            id: String(exam.id || `exam:${item}:${exam.date || ''}`).trim(),
            item,
            date: exam.date || '',
            bodyPart: exam.bodyPart || inferBodyPart(`${item} ${result} ${exam.note || ''}`),
            result,
            note: exam.note || '',
            conditionId: exam.conditionId || '',
            conditionLabel: exam.conditionLabel || ''
        };
    }

    function defaultSelectedConditionIds(profile = {}) {
        const preferred = new Set(['injury', 'surgery']);
        const selected = (profile.conditions || [])
            .filter((condition) => preferred.has(condition.type || ''))
            .map(conditionKey)
            .filter(Boolean);
        if (selected.length) return selected;
        return (profile.examResults || [])
            .map((exam) => `exam:${normalizeExamResult(exam).id}`)
            .filter(Boolean);
    }

    function currentSelectedConditionIds(ctx, profile = {}) {
        const existing = Array.isArray(ctx._planAiConditionIds) ? ctx._planAiConditionIds : defaultSelectedConditionIds(profile);
        const valid = new Set([
            ...(profile.conditions || []).map(conditionKey),
            ...(profile.examResults || []).map((exam) => `exam:${normalizeExamResult(exam).id}`)
        ]);
        return existing.filter((id) => valid.has(id));
    }

    function currentTemporaryConditions(ctx) {
        const input = bodyValue('planAiTempConditions');
        const source = input || (Array.isArray(ctx._planAiTemporaryConditions) ? ctx._planAiTemporaryConditions.join('、') : '');
        return splitTags(source).map((label, index) => ({
            id: `temp:${label}`,
            label,
            type: 'temporary',
            severity: '',
            bodyPart: inferBodyPart(label),
            avoid: [],
            note: index === 0 ? '本次生成临时指定' : ''
        }));
    }

    function buildConditionTargets(profile = {}, selectedIds = [], temporaryConditions = []) {
        const selected = new Set(selectedIds);
        const known = (profile.conditions || []).map(normalizeCondition);
        const exams = (profile.examResults || []).map(normalizeExamResult);
        const selectedExams = exams.filter((exam) => selected.has(`exam:${exam.id}`));
        const target = [
            ...known.filter((condition) => selected.has(condition.id)),
            ...selectedExams.map((exam) => ({ ...exam, type: 'exam-result', label: exam.item || exam.result || '检查结果', severity: '', avoid: [], note: [exam.result, exam.note].filter(Boolean).join('；') })),
            ...temporaryConditions
        ];
        const safetyOnly = known.filter((condition) => !selected.has(condition.id));
        const examEvidence = exams.filter((exam) => !selected.has(`exam:${exam.id}`));
        return { target, safetyOnly, examEvidence };
    }

    function partitionRehabWeeklyByConditions(rehabWeekly = [], selectedIds = [], temporaryConditions = [], profile = {}) {
        const selected = new Set(selectedIds);
        const selectedParts = new Set((profile.conditions || []).filter((condition) => selected.has(conditionKey(condition))).map((condition) => normalizeCondition(condition).bodyPart).filter(Boolean));
        (profile.examResults || []).filter((exam) => selected.has(`exam:${normalizeExamResult(exam).id}`)).forEach((exam) => {
            const part = normalizeExamResult(exam).bodyPart;
            if (part) selectedParts.add(part);
        });
        const temporaryParts = new Set(temporaryConditions.map((condition) => condition.bodyPart).filter(Boolean));
        const target = [];
        const safetyOnly = [];
        (rehabWeekly || []).forEach((week) => {
            const base = { weekStart: week.weekStart || '', visitDate: week.visitDate || '', therapistAssessment: week.therapistAssessment || '', homework: week.homework || '' };
            const targetActions = [];
            const safetyActions = [];
            (week.actions || []).forEach((action) => {
                const part = action.bodyPart || inferBodyPart(`${action.name || ''} ${action.rawDescription || ''} ${action.coachNote || ''}`);
                const linked = action.conditionId && selected.has(action.conditionId);
                const inferredMatch = !action.conditionId && part && (selectedParts.has(part) || temporaryParts.has(part));
                if (linked || inferredMatch) targetActions.push(action);
                else safetyActions.push(action);
            });
            if (targetActions.length) target.push({ ...base, actions: targetActions });
            if (safetyActions.length) safetyOnly.push({ ...base, actions: safetyActions });
        });
        return { target, safetyOnly };
    }

    function summarizeBodyPartConstraints(profile = {}, rehabWeekly = [], selectedIds = [], temporaryConditions = []) {
        const map = new Map();
        const selected = new Set(selectedIds);
        const ensure = (part) => {
            const key = String(part || '').trim();
            if (!key) return null;
            if (!map.has(key)) map.set(key, { bodyPart: key, sources: [], avoid: [], required: [], cautious: [], dropped: [], maxIntensity: '' });
            return map.get(key);
        };
        [...(profile.conditions || []), ...temporaryConditions].forEach((condition) => {
            const normalized = normalizeCondition(condition);
            const part = normalized.bodyPart || inferBodyPart(`${normalized.label || ''} ${(normalized.avoid || []).join(' ')} ${normalized.note || ''}`);
            const row = ensure(part || '其他');
            if (!row) return;
            row.sources.push(`${selected.has(normalized.id) || normalized.type === 'temporary' ? '目标病症' : '安全病症'}:${normalized.label || '未命名'}`);
            if (normalized.severity) row.maxIntensity = normalized.severity === 'severe' ? '低强度/康复优先' : (normalized.severity === 'moderate' ? '中低强度' : row.maxIntensity);
            row.avoid.push(...(normalized.avoid || []));
        });
        (profile.examResults || []).forEach((exam) => {
            const normalized = normalizeExamResult(exam);
            const row = ensure(normalized.bodyPart || '其他');
            if (!row) return;
            row.sources.push(`检查结果:${normalized.item || normalized.result || '未命名'}`);
            if (normalized.result) row.cautious.push(normalized.result.slice(0, 80));
        });
        (rehabWeekly || []).slice(0, 3).forEach((week) => {
            (week.actions || []).forEach((action) => {
                const part = action.bodyPart || inferBodyPart(`${action.name || ''} ${action.rawDescription || ''} ${action.coachNote || ''}`);
                const row = ensure(part || '其他');
                if (!row) return;
                const name = action.name || '未命名动作';
                const status = action.status || 'continued';
                const isTarget = action.conditionId && selected.has(action.conditionId);
                if (['continued', 'progressed'].includes(status)) row.required.push(name);
                if (status === 'dropped') row.dropped.push(name);
                if (status === 'new' || status === 'watch' || action.needsReview || Number(action.painLevel || 0) >= 4) row.cautious.push(`${name}${Number(action.painLevel || 0) ? `(疼痛${Number(action.painLevel || 0)}/10)` : ''}`);
                row.sources.push(`${isTarget ? '目标处方' : '安全处方'}:${week.weekStart || week.visitDate || '未知周'}:${name}`);
            });
        });
        return Array.from(map.values()).map((row) => ({
            bodyPart: row.bodyPart,
            sources: [...new Set(row.sources)].slice(0, 6),
            avoid: [...new Set(row.avoid)].slice(0, 8),
            required: [...new Set(row.required)].slice(0, 8),
            cautious: [...new Set(row.cautious)].slice(0, 8),
            dropped: [...new Set(row.dropped)].slice(0, 8),
            maxIntensity: row.maxIntensity || ''
        }));
    }

    function profileContext(profile = {}) {
        return {
            gender: profile.gender || '',
            age: profile.age || null,
            height: profile.height || null,
            weight: profile.weight || null,
            conditions: Array.isArray(profile.conditions) ? profile.conditions : [],
            examResults: Array.isArray(profile.examResults) ? profile.examResults : [],
            allergies: Array.isArray(profile.allergies) ? profile.allergies : [],
            preferences: profile.preferences || { equipment: [], sports: [] },
            vitals: profile.vitals || { restingHR: null }
        };
    }

    function formatMinutes(seconds = 0) {
        const minutes = Math.round(Number(seconds || 0) / 60);
        return minutes > 0 ? `${minutes}分钟` : '';
    }

    function summarizeActualSets(sets = []) {
        const list = (Array.isArray(sets) ? sets : []).slice(0, 8).map((set) => {
            const weight = Number(set.weightKg || 0);
            const reps = Number(set.reps || 0);
            const action = String(set.action || set.actionName || '').trim();
            const body = weight > 0 || reps > 0
                ? `${weight > 0 ? `${weight}kg` : '自重'}×${reps || 0}`
                : '';
            return [action, body, set.note ? `备注:${set.note}` : ''].filter(Boolean).join(' ');
        }).filter(Boolean);
        return list;
    }

    const trainingDay = (ctx, record) => record.dayKey || ctx.historyDayKey?.(record) || '';

    function summarizeActualWorkoutHistory(ctx, records) {
        return records
            .map((record) => {
                const names = ctx.historyNames?.(record) || (record.actions || []).map((action) => action.name || '未命名');
                const actions = (record.actions || []).slice(0, 8).map((action) => ({
                    name: action.name || '',
                    phase: action.phase || '',
                    sets: Number(action.sets || 0),
                    reps: Number(action.reps || 0),
                    work: Number(action.work || 0),
                    isAlt: !!action.isAlt
                }));
                return {
                    date: trainingDay(ctx, record),
                    source: record.plan ? 'plan-workout' : (record.type === 'cardio' ? 'cardio' : 'workout'),
                    minutes: formatMinutes(record.duration),
                    calories: Number(record.cardio?.calories || 0),
                    names: names.slice(0, 10),
                    actions,
                    actualSets: summarizeActualSets(record.actualSets),
                    manualStop: !!record.manualStop,
                    stopReason: record.stopReason || null,
                    discomfort: record.discomfort || null,
                    rpe: record.rpe || null
                };
            });
    }

    function summarizeTodayHistory(ctx, today) {
        const records = (ctx.activeRecords?.(ctx.db?.history || []) || [])
            .filter((record) => trainingDay(ctx, record) === today)
            .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0)).slice(0, 6);
        return summarizeActualWorkoutHistory(ctx, records);
    }

    function summarizeManualExercises(ctx, today) {
        return (ctx.activeRecords?.(ctx.db?.health?.exerciseLogs || []) || [])
            .filter((entry) => entry.date === today)
            .slice(-8)
            .map((entry) => ({
                source: 'manual-exercise',
                type: entry.type || '',
                name: ctx.exerciseLabel?.(entry.type, entry) || entry.customName || entry.type || '运动',
                minutes: Number(entry.minutes || 0),
                calories: Number(entry.calories || 0),
                distance: Number(entry.distance || 0),
                weightKg: Number(entry.weightKg || 0),
                sets: Number(entry.sets || 0),
                repsPerSet: Number(entry.repsPerSet || 0),
                note: String(entry.note || '').slice(0, 120)
            }));
    }

    function ensurePlanAiPrescriptionCatalog(ctx) {
        if (!window.actionIdentity?.ensurePrescriptionActionCatalog) return;
        const before = JSON.stringify((ctx.db?.health?.rehabWeekly || []).flatMap((week) => (week.actions || []).map((action) => action.prescriptionActionId || '')));
        window.actionIdentity.ensurePrescriptionActionCatalog(ctx.db || {});
        const after = JSON.stringify((ctx.db?.health?.rehabWeekly || []).flatMap((week) => (week.actions || []).map((action) => action.prescriptionActionId || '')));
        if (before !== after) ctx.save?.({ render: false });
    }

    function summarizeRehabWeekly(ctx, limit = 3) {
        ensurePlanAiPrescriptionCatalog(ctx);
        const prescriptionMap = new Map((window.actionIdentity?.getPrescriptionActionCatalog?.(ctx.db || {}) || []).map((item) => [item.id, item]));
        const weeks = ctx.activeRecords?.(ctx.db?.health?.rehabWeekly || []) || [];
        return weeks.slice()
            .sort((a, b) => String(b.weekStart || '').localeCompare(String(a.weekStart || '')) || Number(b.updatedAt || 0) - Number(a.updatedAt || 0))
            .slice(0, limit)
            .map((week) => ({
                weekStart: week.weekStart || '',
                visitDate: week.visitDate || '',
                therapistAssessment: week.therapistAssessment || '',
                homework: week.homework || '',
                actions: (week.actions || []).map((action) => ({
                    actionId: action.actionId || '',
                    prescriptionActionId: action.prescriptionActionId || '',
                    name: prescriptionMap.get(action.prescriptionActionId)?.displayName || action.name || '',
                    rawName: action.name || '',
                    standardName: prescriptionMap.get(action.prescriptionActionId)?.displayName || action.name || '',
                    aliases: prescriptionMap.get(action.prescriptionActionId)?.aliases || [],
                    linkedActionId: prescriptionMap.get(action.prescriptionActionId)?.linkedActionId || '',
                    regressionIds: prescriptionMap.get(action.prescriptionActionId)?.regressionIds || [],
                    progressionIds: prescriptionMap.get(action.prescriptionActionId)?.progressionIds || [],
                    status: action.status || 'continued',
                    rawDescription: action.rawDescription || '',
                    bodyPart: action.bodyPart || '',
                    spec: action.spec || null,
                    painLevel: Number(action.painLevel || 0),
                    confidence: Number(action.confidence || 0),
                    needsReview: !!action.needsReview,
                    dosage: action.dosage || '',
                    coachNote: action.coachNote || '',
                    progressesFrom: action.progressesFrom || null
                }))
            }));
    }

    function summarizePrescriptionActionCatalog(ctx, rehabWeekly = null) {
        ensurePlanAiPrescriptionCatalog(ctx);
        const scopedIds = Array.isArray(rehabWeekly)
            ? new Set(rehabWeekly.flatMap((week) => (week.actions || []).map((action) => action.prescriptionActionId).filter(Boolean)))
            : null;
        const catalog = (window.actionIdentity?.getPrescriptionActionCatalog?.(ctx.db || {}) || [])
            .filter((item) => !scopedIds || scopedIds.has(item.id));
        const byId = new Map(catalog.map((item) => [item.id, item]));
        return catalog.map((item) => ({
            id: item.id,
            displayName: item.displayName,
            aliases: item.aliases || [],
            linkedActionId: item.linkedActionId || '',
            linkedActionName: item.linkedActionId ? (ctx.db?.actions || []).find((action) => action.id === item.linkedActionId)?.name || '' : '',
            regression: (item.regressionIds || []).map((id) => byId.get(id)?.displayName || id),
            progression: (item.progressionIds || []).map((id) => byId.get(id)?.displayName || id),
            bodyPart: item.bodyPart || '',
            conditionLabel: item.conditionLabel || '',
            latestStatus: item.latestStatus || '',
            latestPainLevel: Number(item.latestPainLevel || 0),
            defaultSpec: item.defaultSpec || null
        }));
    }

    const normalizePlanActionSearchText = (value = '') => String(value || '')
        .trim()
        .replace(/[\s·•、，。；;:：()（）【】\[\]_-]+/g, '')
        .toLowerCase();

    function planActionSpecFingerprint(spec = null) {
        if (!spec || typeof spec !== 'object') return 'missing';
        const coerced = coerceAiSpec({ spec }, { preserveUserValues: true }).spec || {};
        const base = ['sets', 'reps', 'work', 'repRest', 'actionRest', 'isAlt', 'mode']
            .map((key) => `${key}:${coerced[key] ?? ''}`)
            .join('|');
        const extras = [];
        if (Number(coerced.weight || 0) > 0) extras.push(`weight:${coerced.weight}`, `weightUnit:${coerced.weightUnit || 'kg'}`);
        if (Number(coerced.targetRpe || 0) >= 1) extras.push(`targetRpe:${coerced.targetRpe}`);
        return extras.length ? `${base}|${extras.join('|')}` : base;
    }

    function planActionSpecFromSource(source = {}, category = 'main') {
        if (source.source === 'prescription') {
            const dose = window.planPolicy?.parsePrescriptionDose?.(source);
            return dose?.complete ? coerceAiSpec({ name: source.name || '', category, spec: dose.spec }, { preserveUserValues: true }).spec : null;
        }
        const spec = [source.spec, source.suggestedSpec, source.prescription].find(isPlainObject) || {};
        return coerceAiSpec({
            name: source.name || source.title || source.actionName || '',
            category,
            spec: {
                ...spec,
                sets: spec.sets ?? source.sets,
                reps: spec.reps ?? source.reps ?? source.repsPerSet,
                work: spec.work ?? source.work ?? source.duration,
                repRest: spec.repRest ?? source.repRest,
                actionRest: spec.actionRest ?? source.actionRest ?? source.rest,
                groupRest: spec.groupRest ?? source.groupRest,
                isAlt: spec.isAlt ?? source.isAlt,
                mode: spec.mode ?? source.mode,
                weight: spec.weight ?? source.weight,
                weightUnit: spec.weightUnit ?? source.weightUnit,
                targetRpe: spec.targetRpe ?? source.targetRpe
            }
        }, { preserveUserValues: true }).spec;
    }

    function planActionChoiceCategory(source = {}, fallback = 'main') {
        const text = source.category || source.phase || source.type || source.section || '';
        return normalizeAiCategory(text || window.planPolicy?.inferCategory?.(text, source.name || source.title || source.actionName || '') || fallback);
    }

    function planActionChoiceMeta(choice = {}) {
        const fullMeta = window.planPolicy?.actionMetaForName?.([choice.name, choice.rawDescription, choice.description, choice.note].filter(Boolean).join(' ')) || {};
        const meta = fullMeta.knownAction ? fullMeta : (window.planPolicy?.actionMetaForName?.(choice.name || '') || {});
        return {
            ...choice,
            actionKey: choice.actionKey || meta.actionKey || '',
            canonicalName: choice.canonicalName || (fullMeta.knownAction ? fullMeta.canonicalName : '') || choice.name || '',
            progressionGroup: choice.progressionGroup || meta.progressionGroup || '',
            progressionLevel: Number(choice.progressionLevel ?? meta.progressionLevel ?? 0),
            chainId: choice.chainId || meta.chainId || ''
        };
    }

    function buildPlanActionChoiceCatalog(ctx) {
        const choices = [];
        const seen = new Set();
        const active = (list) => ctx.activeRecords?.(list || []) || (Array.isArray(list) ? list.filter((item) => item && !item.deleted && !item.deletedAt) : []);
        const addChoice = (choice = {}) => {
            const name = String(choice.name || '').trim();
            if (!name) return;
            const source = choice.source || 'action-library';
            const sourceId = String(choice.refId || choice.sourceActionId || choice.prescriptionActionId || choice.routineId || name);
            const key = `${source}:${sourceId}:${normalizePlanActionSearchText(name)}`;
            if (seen.has(key)) return;
            seen.add(key);
            const category = planActionChoiceCategory(choice, 'main');
            const parsedSpec = planActionSpecFromSource(choice, category);
            const doseInfo = source === 'prescription' && !parsedSpec ? window.planPolicy?.parsePrescriptionDose?.(choice) : null;
            const missingDose = source === 'prescription' && !parsedSpec;
            const enriched = planActionChoiceMeta({
                ...choice,
                id: key,
                name,
                category,
                spec: parsedSpec,
                missingDose,
                partialSpec: doseInfo?.partialSpec || null
            });
            enriched.searchText = [
                enriched.name,
                enriched.canonicalName,
                enriched.sourceLabel,
                enriched.routineName,
                enriched.rawDescription,
                enriched.description,
                enriched.note,
                Array.isArray(enriched.aliases) ? enriched.aliases.join(' ') : '',
                Array.isArray(enriched.tags) ? enriched.tags.join(' ') : '',
                                (window.actionTaxonomy?.normalizeBodyParts?.(
                    Array.isArray(enriched.bodyParts) && enriched.bodyParts.length
                        ? enriched.bodyParts
                        : enriched.bodyPart
                ) || []).join(' ')
            ].filter(Boolean).join(' ');
            choices.push(enriched);
        };
        if (window.actionIdentity?.ensurePrescriptionActionCatalog) {
            window.actionIdentity.ensurePrescriptionActionCatalog(ctx.db || {});
        }
        summarizeRehabWeekly(ctx, 8).forEach((week, weekIndex) => {
            (week.actions || []).forEach((action, actionIndex) => addChoice({
                ...action,
                source: 'prescription',
                sourceLabel: '处方动作',
                refId: action.prescriptionActionId || action.actionId || `${week.weekStart || week.visitDate || weekIndex}:${actionIndex}`,
                prescriptionActionId: action.prescriptionActionId || action.actionId || '',
                weekStart: week.weekStart || '',
                name: action.standardName || action.name || '',
                aliases: action.aliases || [],
                rawDescription: [action.rawDescription, action.dosage, action.coachNote].filter(Boolean).join(' · ')
            }));
        });
        (window.actionIdentity?.getPrescriptionActionCatalog?.(ctx.db || {}) || []).forEach((action) => addChoice({
            ...action,
            name: action.displayName || action.name || '',
            source: 'prescription',
            sourceLabel: '处方动作',
            refId: action.id,
            prescriptionActionId: action.id,
            sourceActionId: action.linkedActionId || '',
            rawDescription: [
                (action.aliases || []).filter((name) => name !== action.displayName).join('、'),
                action.bodyPart,
                action.conditionLabel
            ].filter(Boolean).join(' · '),
            spec: action.defaultSpec || null
        }));
        active(ctx.db?.actions || []).forEach((action) => {
            if (action.libOnly !== true) return;
            addChoice({
                ...action,
                source: 'action-library',
                sourceLabel: '动作库',
                refId: action.id || action.name,
                sourceActionId: action.id || action.sourceActionId || '',
                description: action.description || action.note || ''
            });
        });
        active(ctx.db?.routines || []).forEach((routine) => {
            (routine.actions || []).forEach((action, actionIndex) => addChoice({
                ...action,
                source: 'routine-library',
                sourceLabel: '方案库',
                routineId: routine.id || '',
                routineName: routine.name || routine.title || '',
                refId: `${routine.id || routine.name || 'routine'}:${action.sourceActionId || action.id || actionIndex}`,
                sourceActionId: action.sourceActionId || action.id || '',
                description: [routine.name || routine.title, action.description || action.note].filter(Boolean).join(' ')
            }));
        });
        return choices;
    }

    function renderPlanActionChoiceHtml(ctx, choices = [], applyMethod = 'applyPlanActionChoiceToPreview') {
        const esc = ctx.escapeHtml ? ctx.escapeHtml.bind(ctx) : (value) => String(value ?? '');
        if (!choices.length) return '<div class="plan-action-choice-empty">没有匹配的处方或动作库动作</div>';
        return choices.map((choice) => {
            const meta = [choice.sourceLabel, choice.routineName, choice.weekStart, choice.missingDose ? '待补剂量' : ''].filter(Boolean).join(' · ');
            const detail = choice.rawDescription || choice.description || choice.note || '';
            return `<button class="plan-action-choice" type="button" data-plan-action-choice-id="${esc(choice.id)}" onclick="data.${applyMethod}(this)"><span><strong>${esc(choice.name)}</strong><small>${esc(meta || '动作')}</small></span>${detail ? `<em>${esc(truncate(detail, 60))}</em>` : ''}</button>`;
        }).join('');
    }

    function planActionChoiceMatchesText(choice = {}, text = '') {
        const needle = normalizePlanActionSearchText(text);
        if (!needle || !choice) return false;
        const values = [choice.name, choice.canonicalName, ...(Array.isArray(choice.aliases) ? choice.aliases : [])]
            .map((value) => normalizePlanActionSearchText(value))
            .filter(Boolean);
        if (values.some((value) => value === needle)) return true;
        const textMeta = window.planPolicy?.actionMetaForName?.(text) || {};
        if (textMeta.actionKey && choice.actionKey && textMeta.actionKey === choice.actionKey) return true;
        return choice.source === 'prescription'
            && values.some((value) => value.length >= 3 && (needle.includes(value) || value.includes(needle)));
    }

    function resolvePlanActionChoiceForText(ctx, text = '', preferredChoiceId = '') {
        const preferred = preferredChoiceId ? ctx.findPlanActionChoiceById?.(preferredChoiceId) : null;
        if (preferred) return preferred;
        const meta = window.planPolicy?.actionMetaForName?.(text) || {};
        const queries = [...new Set([text, meta.canonicalName].filter(Boolean))];
        const exact = queries
            .flatMap((query) => ctx.searchPlanActionChoices?.(query, 12) || [])
            .find((choice) => planActionChoiceMatchesText(choice, text));
        return exact || null;
    }

    function applyPlanActionChoiceToFields(root, choice = {}) {
        if (!root) return;
        const setVal = (sel, v) => {
            const el = root.querySelector?.(sel);
            if (el && v !== undefined && v !== null) el.value = v;
        };
        const missing = Boolean(choice.missingDose || (choice.source === 'prescription' && !choice.spec));
        const s = missing ? (choice.partialSpec || {}) : (choice.spec || planActionSpecFromSource(choice, choice.category || 'main') || {});
        [
            ['#planEditName', choice.name || ''],
            ['#planEditCategory', choice.category || 'main'],
            ['#planEditMode', s.mode || 'reps'],
            ['#planEditSets', missing ? (Number(s.sets || 0) >= 1 ? Number(s.sets) : '') : Number(s.sets || 1)],
            ['#planEditReps', missing ? (Number(s.reps || 0) > 0 ? Number(s.reps) : '') : Number(s.reps || 0)],
            ['#planEditWork', missing ? (Number(s.work || 0) > 0 ? Number(s.work) : '') : Number(s.work || 0)],
            ['#planEditRepRest', s.repRest != null ? Number(s.repRest) : 0],
            ['#planEditRest', s.actionRest != null && s.actionRest !== '' ? Number(s.actionRest) : 45],
            ['#planEditWeight', Number(s.weight || 0) > 0 ? Number(s.weight) : ''],
            ['#planEditWeightUnit', s.weightUnit],
            ['#planEditTargetRpe', Number(s.targetRpe || 0) >= 1 ? Number(s.targetRpe) : '']
        ].forEach(([sel, val]) => setVal(sel, val));
        const altEl = root.querySelector?.('#planEditIsAlt');
        if (altEl) altEl.checked = !!s.isAlt;
        const reason = root.querySelector?.('#planEditReason');
        if (reason && !String(reason.value || '').trim()) reason.value = `${choice.sourceLabel || '已选动作'}：${choice.name || ''}`;
    }

    window.dataPlanAi = {
        planAiQuickPrompts() {
            return [
                '优化我现有的计划',
                '参考今日反馈调整计划',
                '优先安排恢复和低负荷训练'
            ];
        },

        planAiTypeOptions() {
            return ['rehab', 'cut', 'bulk', 'maintenance', 'custom'];
        },

        planActionChoiceCatalog() {
            return buildPlanActionChoiceCatalog(this);
        },

        searchPlanActionChoices(query = '', limit = 8) {
            const needle = normalizePlanActionSearchText(query);
            const ranked = (this.planActionChoiceCatalog?.() || []).map((choice, index) => {
                const name = normalizePlanActionSearchText(choice.name);
                const canonical = normalizePlanActionSearchText(choice.canonicalName);
                const haystack = normalizePlanActionSearchText(choice.searchText || '');
                let score = 0;
                if (!needle) score = choice.source === 'prescription' ? 40 : 20;
                else if (name === needle || canonical === needle) score = 100;
                else if (name.startsWith(needle) || canonical.startsWith(needle)) score = 80;
                else if (name.includes(needle) || canonical.includes(needle)) score = 65;
                else if (haystack.includes(needle)) score = 45;
                if (choice.source === 'prescription') score += 12;
                if (choice.source === 'action-library') score += 6;
                return { choice, score, index };
            }).filter((entry) => entry.score > 0);
            return ranked.sort((a, b) => b.score - a.score || a.index - b.index).slice(0, limit).map((entry) => entry.choice);
        },

        findPlanActionChoiceById(choiceId = '') {
            const id = String(choiceId || '');
            if (!id) return null;
            return (this.planActionChoiceCatalog?.() || []).find((choice) => [choice.id, choice.prescriptionActionId, choice.sourceActionId].some((value) => String(value || '') === id)) || null;
        },

        resolvePlanActionChoiceForText(text = '', preferredChoiceId = '') {
            return resolvePlanActionChoiceForText(this, text, preferredChoiceId);
        },

        renderPlanActionChoiceHtmlFor(choices = [], applyMethod = 'addPlanActionChoiceToDraft') {
            return renderPlanActionChoiceHtml(this, choices, applyMethod);
        },

        renderPlanActionSuggestions(input) {
            const itemEl = input?.closest?.('.plan-ai-preview-item');
            const box = itemEl?.querySelector?.('[data-plan-action-suggestions]');
            if (!box) return;
            box.innerHTML = renderPlanActionChoiceHtml(this, this.searchPlanActionChoices(input?.value || '', 6), 'applyPlanActionChoiceToPreview');
        },

        applyPlanActionChoiceToPreview(button) {
            const itemEl = button?.closest?.('.plan-ai-preview-item');
            const choice = this.findPlanActionChoiceById?.(button?.getAttribute?.('data-plan-action-choice-id') || '');
            if (!itemEl || !choice) return;
            const plans = this.collectPlanAiPreviewPlans(itemEl, choice);
            this.previewPlanAiPlans(plans, { rxRevision: this._planAiPreviewRxRevision });
            this.focusPlanAiPreviewItem({ name: choice.canonicalName || choice.name }, true);
        },

        renderPlanEditActionSuggestions(input) {
            const box = document.getElementById?.('planEditActionSuggestions');
            if (!box) return;
            box.innerHTML = renderPlanActionChoiceHtml(this, this.searchPlanActionChoices(input?.value || '', 6), 'applyPlanActionChoiceToEdit');
        },

        applyPlanActionChoiceToEdit(button) {
            const choice = this.findPlanActionChoiceById?.(button?.getAttribute?.('data-plan-action-choice-id') || '');
            const modal = document.getElementById?.('planEditName')?.closest?.('.modal-body') || document;
            if (!choice) return;
            applyPlanActionChoiceToFields(modal, choice);
            document.getElementById?.('planEditName')?.setAttribute('data-plan-edit-choice-id', choice.id || '');
            document.getElementById?.('planEditActionSuggestions')?.replaceChildren();
        },

        renderPlanAiTypeChips(typesInput = 'rehab') {
            const selected = new Set(normalizePlanTypes(typesInput));
            return this.planAiTypeOptions().map((type) => {
                const info = this.planTypeMeta?.(type) || { label: type, icon: 'event_note' };
                const active = selected.has(type);
                return `<button class="md-chip plan-ai-type-chip ${active ? 'active' : ''}" type="button" onclick="data.togglePlanAiType('${type}')" aria-pressed="${active}"><span class="material-symbols-rounded">${this.escapeHtml(info.icon || 'event_note')}</span>${this.escapeHtml(info.label)}</button>`;
            }).join('');
        },

        renderPlanAiModeChips(mode = 'today') {
            const current = mode === 'week' ? 'week' : 'today';
            return [['today', '今日'], ['week', '7天']].map(([key, label]) => {
                const active = current === key;
                return `<button class="md-chip plan-ai-mode-chip ${active ? 'active' : ''}" type="button" data-plan-ai-mode="${key}" onclick="data.togglePlanAiMode('${key}')" aria-pressed="${active}">${label}</button>`;
            }).join('');
        },

        renderPlanAiConditionChips() {
            const profile = profileContext(this.db.health?.profile || {});
            const selected = new Set(currentSelectedConditionIds(this, profile));
            const conditions = (profile.conditions || []).map(normalizeCondition).filter((condition) => condition.label);
            const exams = (profile.examResults || []).map(normalizeExamResult).filter((exam) => exam.item || exam.result);
            if (!conditions.length && !exams.length) return '<div class="plan-ai-condition-empty">健康档案暂无诊断/检查结果；可在下方填写本次临时病症。</div>';
            const conditionHtml = conditions.map((condition) => {
                const active = selected.has(condition.id);
                const meta = [condition.bodyPart, condition.severity].filter(Boolean).join(' · ');
                return `<button class="md-chip plan-ai-condition-chip ${active ? 'active' : ''}" type="button" data-plan-ai-condition-id="${this.escapeHtml(condition.id)}" onclick="data.togglePlanAiConditionFromEvent(event)" aria-pressed="${active}">${this.escapeHtml(condition.label)}${meta ? `<small>${this.escapeHtml(meta)}</small>` : ''}</button>`;
            }).join('');
            const examHtml = exams.map((exam) => {
                const id = `exam:${exam.id}`;
                const active = selected.has(id);
                const label = exam.item || exam.result || '检查结果';
                const meta = [exam.bodyPart, exam.date].filter(Boolean).join(' · ');
                return `<button class="md-chip plan-ai-condition-chip plan-ai-exam-chip ${active ? 'active' : ''}" type="button" data-plan-ai-condition-id="${this.escapeHtml(id)}" onclick="data.togglePlanAiConditionFromEvent(event)" aria-pressed="${active}">${this.escapeHtml(label)}${meta ? `<small>${this.escapeHtml(meta)}</small>` : ''}</button>`;
            }).join('');
            return [conditionHtml, examHtml].filter(Boolean).join('');
        },

        refreshPlanAiConditionChips() {
            const row = document.getElementById('planAiConditionChipRow');
            if (row) row.innerHTML = this.renderPlanAiConditionChips();
        },

        togglePlanAiCondition(conditionId = '') {
            const profile = profileContext(this.db.health?.profile || {});
            const valid = new Set([
                ...(profile.conditions || []).map(conditionKey),
                ...(profile.examResults || []).map((exam) => `exam:${normalizeExamResult(exam).id}`)
            ]);
            const id = String(conditionId || '');
            if (!valid.has(id)) return;
            const set = new Set(currentSelectedConditionIds(this, profile));
            if (set.has(id)) set.delete(id);
            else set.add(id);
            this._planAiConditionIds = [...set];
            this.refreshPlanAiConditionChips();
        },

        togglePlanAiConditionFromEvent(event) {
            const id = event?.currentTarget?.getAttribute?.('data-plan-ai-condition-id') || '';
            this.togglePlanAiCondition(id);
        },

        buildPlanAiContext(mode = 'today', userText = '', typesInput = 'rehab', options = {}) {
            const prefs = this.ensurePlanPrefs?.() || {};
            const tpl = window.dataAiTemplates;
            const prefResult = tpl?.buildPromptMessages('plan_generate', {}, this.db) || {};
            const prefSys = prefResult.messages?.find(m => m.role === 'system')?.content || '';
            const prefTagsStr = prefResult.prefTags || '';
            const today = this.logicalDateKey?.() || this.dateKey(new Date());
            const types = normalizePlanTypes(typesInput);
            const metas = types.map((type) => this.planTypeMeta?.(type) || { label: '训练计划' });
            const prefEquipment = equipmentLabels(prefs, this.planEquipmentOptions?.() || []);
            const profile = profileContext(this.db.health?.profile || {});
            const selectedConditionIds = currentSelectedConditionIds(this, profile);
            const temporaryConditions = currentTemporaryConditions(this);
            const conditionTargets = buildConditionTargets(profile, selectedConditionIds, temporaryConditions);
            const profileEquipment = Array.isArray(profile.preferences?.equipment) ? profile.preferences.equipment : [];
            const allEquipment = [...new Set([...prefEquipment, ...profileEquipment].map((item) => String(item || '').trim()).filter(Boolean))];
            const todayCompleted = {
                date: today,
                workouts: summarizeTodayHistory(this, today),
                manualExercises: summarizeManualExercises(this, today)
            };
            const rehabWeekly = summarizeRehabWeekly(this, 6);
            const prescriptionCatalog = summarizePrescriptionActionCatalog(this, rehabWeekly);
            const unclassifiedBodyParts = window.actionIdentity?.listUnclassifiedBodyPartActions?.(this.db || {})?.actions || [];
            const rehabByCondition = partitionRehabWeeklyByConditions(rehabWeekly, selectedConditionIds, temporaryConditions, profile);
            const bodyPartConstraints = summarizeBodyPartConstraints(profile, rehabWeekly, selectedConditionIds, temporaryConditions);
            const rangeFromPrompt = (window.advicePanel?.parsePromptAnalysisRange || window.data?.parsePromptAnalysisRange || this.parsePromptAnalysisRange)?.(userText);
            const planRange = options.range || (rangeFromPrompt && rangeFromPrompt !== 'auto' ? rangeFromPrompt : (mode === 'week' ? 'week' : 'week'));
            const rangeDays = planRange === 'month' ? 30 : (planRange === 'all' ? 90 : (planRange === 'today' ? 1 : 7));
            const rangeLabel = planRange === 'month' ? '最近 30 天' : (planRange === 'all' ? '全部历史' : (planRange === 'today' ? '今日' : '最近 7 天'));
            const queryContext = (typeof this.queryContextData === 'function')
                ? this.queryContextData({ prompt: userText, range: planRange, contexts: { training: true } })
                : ((typeof window !== 'undefined' && typeof window.data?.queryContextData === 'function')
                    ? window.data.queryContextData({ prompt: userText, range: planRange, contexts: { training: true } })
                    : null);
            const rawPast = (queryContext?.rangeDailyPlans || queryContext?.pastAndTodayPlans || this.activeRecords(this.db.dailyPlans || []))
                .filter((plan) => String(plan.date || '') <= today);
            const pastAndTodayPlans = rawPast
                .filter((plan) => types.includes(plan.type || 'rehab'))
                .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
            const rawFuture = (queryContext?.futureDailyPlans || this.activeRecords(this.db.dailyPlans || []))
                .filter((plan) => String(plan.date || '') > today);
            const futureDailyPlans = rawFuture
                .filter((plan) => types.includes(plan.type || 'rehab'))
                .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
            let startDateKey = null;
            if (planRange === 'today') {
                startDateKey = today;
            } else if (planRange === 'week' || planRange === 'month') {
                const days = planRange === 'month' ? 30 : 7;
                const d = new Date(today + 'T00:00:00');
                if (!isNaN(d.getTime())) {
                    d.setDate(d.getDate() - (days - 1));
                    const y = d.getFullYear();
                    const m = String(d.getMonth() + 1).padStart(2, '0');
                    const day = String(d.getDate()).padStart(2, '0');
                    startDateKey = `${y}-${m}-${day}`;
                }
            }
            const allowedDates = new Set();
            for (const plan of pastAndTodayPlans) {
                if (!plan.date) continue;
                if (startDateKey && plan.date < startDateKey) continue;
                allowedDates.add(plan.date);
                if (allowedDates.size >= rangeDays) break;
            }
            let allPlansTruncationNotice = '';
            if (planRange === 'all') {
                const totalUniqueDates = new Set(pastAndTodayPlans.map(p => p.date).filter(Boolean)).size;
                if (totalUniqueDates > rangeDays) {
                    allPlansTruncationNotice = `（历史全部计划共 ${totalUniqueDates} 个日期，因长度限制已裁剪，仅保留最近 ${rangeDays} 个日期）`;
                }
            }
            const pastWorkouts = (this.activeRecords?.(this.db?.history || []) || [])
                .filter((record) => {
                    const day = trainingDay(this, record);
                    return day && day < today && (!startDateKey || day >= startDateKey);
                })
                .sort((a, b) => Number(Boolean(b.manualStop || b.discomfort || b.stopReason)) -
                    Number(Boolean(a.manualStop || a.discomfort || a.stopReason)) ||
                    trainingDay(this, b).localeCompare(trainingDay(this, a)))
                .slice(0, 8);
            const recentPlans = pastAndTodayPlans
                .filter((plan) => allowedDates.has(plan.date) && (!startDateKey || plan.date >= startDateKey))
                .map((plan) => ({
                date: plan.date,
                type: plan.type || 'rehab',
                title: plan.title || '',
                notes: plan.notes,
                completion: this.completionRate?.(plan),
                items: (plan.items || []).filter((item) => !item.deleted).map((item) => ({
                    name: item.name,
                    status: item.status,
                    doneSets: item.doneSets != null ? item.doneSets : (item.status === 'done' ? item.spec?.sets : 0),
                    plannedSets: item.spec?.sets || null,
                    currentLevel: item.currentLevel,
                    manualStop: !!item.manualStop,
                    stopReason: item.stopReason || null,
                    discomfort: item.discomfort || null,
                    feedback: item.feedback || null,
                    userOverride: !!item.userOverride
                }))
            }));
            const futurePlansSummary = futureDailyPlans.slice(0, 7).map((plan) => ({
                date: plan.date,
                type: plan.type || 'rehab',
                title: plan.title || '',
                items: (plan.items || []).filter((item) => !item.deleted).map(item => item.name)
            }));
            const targetDates = planAiTargetDates(this, mode, options);
            const currentTargetPlans = this.activeRecords(this.db.dailyPlans || [])
                .filter((plan) => targetDates.includes(plan.date) && types.includes(plan.type || 'rehab'))
                .map((plan) => ({
                    id: plan.id || '',
                    date: plan.date,
                    type: plan.type || 'rehab',
                    title: plan.title || '',
                    notes: plan.notes || '',
                    completion: this.completionRate?.(plan),
                    items: (plan.items || []).filter((item) => item && !item.deleted).map((item) => {
                        let progressionSignal = undefined;
                        const meta = window.planPolicy?.actionMetaForName?.(item.name || '') || {};
                        const chainId = item.chainId || meta.chainId || '';
                        if (chainId && window.planProgression?.evaluate) {
                            const chain = window.planChains?.find?.(chainId) || window.planChains?.get?.(chainId);
                            progressionSignal = window.planProgression.evaluate({
                                taskItem: item,
                                chain,
                                history: this.buildFeedbackHistory?.(chainId, item) || item.progressionHistory || [],
                                planType: plan.type
                            });
                        }
                        return {
                            id: item.id || '',
                            name: item.name || '',
                            category: item.category || 'main',
                            status: item.status || 'todo',
                            spec: item.spec || {},
                            currentLevel: item.currentLevel ?? null,
                            actionKey: item.actionKey || meta.actionKey || '',
                            progressionGroup: item.progressionGroup || meta.progressionGroup || '',
                            progressionLevel: item.progressionLevel ?? meta.progressionLevel ?? null,
                            feedback: item.feedback || null,
                            userOverride: !!item.userOverride,
                            aiReasoning: item.aiReasoning || '',
                            bodyPart: inferBodyPart(`${item.name || ''} ${item.aiReasoning || ''}`),
                            progressionSignal
                        };
                    })
                }));
            const missedCandidates = typeof this.detectMissedPlanCandidates === 'function'
                ? this.detectMissedPlanCandidates({ targetDate: today, types, lookbackDays: 3 }).slice(0, 12)
                : [];
            const adjustmentPrefs = this.db.planAdjustmentPrefs || {};
            const policyContext = window.planPolicy?.buildPlanPolicyContext?.({
                db: this.db || {},
                activeRecords: this.activeRecords?.bind(this),
                sourcePlans: this.activeRecords(this.db.dailyPlans || []),
                types,
                targetDate: targetDates[0] || today
            });
            const currentRx = window.planPolicy?.summarizeActivePrescriptionForAi?.(policyContext) || [];
            const library = window.planPolicy?.summarizeActionLibraryForAi?.(this.db.actions || [], policyContext, 10) || [];
            const userSpecRule = /(\d+\s*(组|次|秒|分钟|min)|次数|时长|每组|保持|休息)/i.test(userText)
                ? '用户补充中的次数/组数/时长/休息=硬约束，写入 spec.sets/reps/work/repRest/actionRest；不安全则 aiReasoning 说明替代值。'
                : '';
            const planJsonShape = '{"date":"YYYY-MM-DD","type":"<rehab|cut|bulk|maintenance|custom>","title":"...","notes":"...","items":[{"name":"...","prescriptionActionId":"","category":"<warmup|main|cooldown>","bodyParts":[],"chainHint":"","spec":{"sets":<int>,"reps":<int>,"work":<int>,"repRest":<int>,"actionRest":<int>,"isAlt":<bool>,"mode":"<reps|hold|alt-reps|alt-hold>"},"cooldownRefs":[],"aiReasoning":"...","durationEstHint":"","requiresUserConfirm":false}]}';
            const catalogShape = unclassifiedBodyParts.length ? '"bodyPartCatalog":[{"name":"...","bodyParts":[]}]' : '';
            const promptMode = mode === 'week' || types.length > 1
                ? `输出严格 JSON：{"plans":[${planJsonShape}]${catalogShape && `,${catalogShape}`}}`
                : `请输出严格 JSON，结构为：${planJsonShape}${catalogShape && `；顶层再加一个与 items 平级的字段 ${catalogShape}`}`;
            const bodyPartEnum = (window.actionTaxonomy?.BODY_PARTS || []).join('/');
            const specRules = [
                '只输出 JSON 本体，不要使用 Markdown 代码块、不要前后加自然语言、不要注释。所有数值字段必须是 number 类型，布尔字段必须是 true/false，禁止用字符串如 "3"、"true"。',
                '字段必填: name、category(warmup/main/cooldown)、spec.sets≥1/reps≥0/work≥0/repRest≥0/actionRest≥0/isAlt/mode（未知处方剂量例外）。按模式填写；0 次或 0 秒休息可以是明确的有效值。',
                '每个目标日期与类型组合恰好一个 plan，日期与类型使用指定值，不能仅在备注提到缺失日期。恢复日可以安排适合的低负荷恢复；只有 notes、没有可用动作的计划无法保存。如果没有安全动作，宁可明确留空并说明原因，也不要编造动作。notes 和 aiReasoning 简短准确，不重复长背景；只选实际必要的动作，不填充无意义动作。',
                'spec.mode 决定动作类型，必须从以下四选一：',
                '  mode="reps"：次数动作（如深蹲、俯卧撑）→ reps≥1, work≥1（每次动作秒数）, isAlt=false',
                '  mode="hold"：静态保持 → reps=0, work>0（保持秒数）, isAlt=false；短时处方照原值。',
                '  mode="alt-reps"：双侧交替次数（如侧弓步、单臂划船）→ reps≥1, work≥1, isAlt=true',
                '  mode="alt-hold"：双侧交替保持 → reps=0, work>0, isAlt=true；短时处方照原值。',
                'category 只能是 warmup（热身）/ main（主训练）/ cooldown（拉伸放松）三选一；不要使用其他词。',
                '阶段难度必须分层：warmup 只用于准备身体，1-2组低中强度；cooldown 只用于拉伸/呼吸/恢复，1-2组低强度，不得作为进阶加量对象；main 才承载主要训练负荷。',
                '一般训练示例只能用于非处方。有效处方组数、时长和休息照原值，不得套模板或自动补量；未记录剂量的处方用 spec:null 并标明待确认。',
                '结合今日实际运动及中止反馈；已做的组数不重复安排，出现中止或不适不能只因用户要求就自动加量。',
                bodyPartEnum
                    ? `bodyParts 是该动作主要涉及的身体部位，多选数组，只能从这 ${bodyPartEnum.split('/').length} 个固定值里取：${bodyPartEnum}；认不准就给空数组 []，不要编造这些之外的部位名。`
                    : '',
                bodyPartEnum && unclassifiedBodyParts.length
                    ? '“待分类部位的处方动作”里的动作即使不进计划，也要在 JSON 顶层 bodyPartCatalog 里各给一条 {"name":"<displayName 原文>","bodyParts":[...]}；认不准就给空数组 []，不要编造这些之外的部位名。'
                    : ''
            ].filter(Boolean).join('\n');
            const overwriteRules = [
                '当前计划覆盖规则: 你正在重写目标日期/类型的计划，而不是只追加动作。必须先参考“目标当前计划完整摘要”。',
                '同日期同类型保存时客户端会保留已完成任务和用户锁定(userOverride=true)任务；你输出的 items 应作为未完成未锁定部分的替代方案。',
                '若当前计划中的未完成动作仍安全且符合最新处方，可保留或微调；若与禁忌、dropped 处方、疼痛>=4/10 或部位排程冲突，必须替换、降级或移到其他日期。',
                '【极其重要：动作进阶与降阶规则】',
                '1. 如果某动作包含了 progressionSignal，你必须严格遵守其 decision 字段的建议（hold/progress/deload/volume-up）。',
                '2. 如果 progressionSignal.decision 为 "progress"，并且提供了 chainAlternatives，你可以从中选择一个进阶动作替换原动作。',
                '3. 如果 progressionSignal.decision 为 "deload"，你可以减少 sets/work/reps 或从 chainAlternatives 选择一个降阶动作。',
                '4. 如果 progressionSignal.decision 为 "volume-up"，建议只增加 sets。',
                '5. 如果 progressionSignal.decision 为 "hold"，严禁替换该动作，维持原有动作和原有规格。',
                '6. 不要随意调整原本已适应良好动作（无 progressionSignal 要求调整）的难度或更换不同动作，以免引起 "莫名其妙的降阶或变动"。',
                '7. 不要无脑堆砌容量（如超过 5 组），如果连续合适，应该优先增加负荷、换高阶动作（如 progressionSignal 所述）。'
            ].join('\n');
            const conditionRules = [
                '病症目标规则: 本次康复计划必须围绕“本次选中训练病症/检查结果”制定；即使某个目标没有对应康复中心处方，也要根据诊断、检查结果、严重程度、禁忌和器材安排中低风险训练。',
                '检查结果规则: 有诊断时检查结果用于细化风险、部位和动作选择；诊断潦草或没有诊断时，可依赖检查结果作为目标来源，但必须更保守并要求用户确认。',
                '目标病症有对应处方时，相关处方是强规则；目标病症没有处方时，可推荐中低风险动作，但必须在 aiReasoning 中写明“非处方建议/需用户确认/风险点”。',
                '未选中病症不能驱动主训练动作；它们只作为安全限制，尤其是禁忌、dropped、watch、疼痛>=4/10 的动作或部位。',
                '不要把不同病症的处方混用：每个康复动作必须能说明服务于哪个目标病症或为什么只是安全替代。'
            ].join('\n');
            const bodyPartRules = mode === 'week'
                ? '部位排程规则: 生成 7 天计划时必须按 bodyPart 分配频次和恢复日；同一疼痛/损伤部位避免连续高负荷训练，优先把处方 required 动作分散到合适日期；cautious/new/watch 动作只能低强度观察，不得自动加量；dropped/avoid 动作不得出现。'
                : '部位排程规则: 生成今日计划时按 warmup → 处方/主训练 → 辅助 → cooldown 排序；同一 bodyPart 动作可分段聚合，但疼痛/损伤部位不得连续高负荷，必须穿插恢复、低强度技术练习或放松；dropped/avoid 动作不得出现。';
            const confirmationRules = '确认规则: 任何非康复中心处方、仅基于诊断推断的中低风险康复动作，requiresUserConfirm 必须为 true，userConfirmed 必须为 false，且 aiReasoning 必须醒目说明“非医嘱新增，需要用户确认”；来自目标病症处方且无疼痛/低置信问题的动作可为 false。';
            const rehabPolicyRules = [
                '自动调整风格: 平衡。最新医嘱是强约束，但“之前动作可以继续做”表示历史稳定动作可作为候选，不代表必须把所有旧动作塞回计划。',
                '动作链: 基础臀桥 -> 夹砖臀桥 -> 骨盆内收夹砖臀桥 是同一条进阶链；单腿臀桥只在“哪侧不稳”条件满足时作为待确认动作，不得自动替代该链。',
                '用户真实体验反馈优先: 疼痛部位、疼痛分数、RPE、不想继续、不再加量、保持下次、不适合都会影响进阶。若用户选择不再加量/保持下次，必须 hold；疼痛>=4 或不适合必须降载或等待确认。',
                '非医嘱新增动作必须在输出中 requiresUserConfirm=true、userConfirmed=false；不要把它伪装成处方动作。'
            ].join('\n');
            const typeInstructions = types.map((type, index) => `${index + 1}. ${type} / ${this.planTypeMeta?.(type)?.label || type}`).join('\n');
            const draftPreselects = Array.isArray(this._planAiDraft?.preselectedItems) ? this._planAiDraft.preselectedItems : [];
            const preselectRule = draftPreselects.length
                ? `用户预选动作与指定参数（除非命中禁忌或 dropped 医嘱，否则必须在输出 items 中保留这些动作与指定组数/次数/秒数/模式/负荷/目标RPE）: ${JSON.stringify(draftPreselects.map((it) => ({ name: it.name, category: it.category, spec: it.spec, source: it.policy?.source || 'template' })))}`
                : '';
            return [
                prefSys || '你是训练日程计划助手。只输出严格 JSON 文本，不要 Markdown 代码块、不要解释、不要追加任何说明。',
                promptMode,
                specRules,
                overwriteRules,
                conditionRules,
                rehabPolicyRules,
                bodyPartRules,
                confirmationRules,
                '已有剂量才完整填写 spec；处方未知剂量保留 spec:null，不得猜填。mode 要匹配动作。',
                mode === 'week'
                    ? `目标日期列表:${JSON.stringify(targetDates)};${types.length > 1 ? `每日期每类型1 plan,共 ${targetDates.length * types.length} 个 plan:${typeInstructions}` : `每天1个${types[0]} plan,共 ${targetDates.length} 个 plan`}`
                    : (types.length > 1
                        ? `目标日期列表:${JSON.stringify(targetDates)};每日期每类型1 plan，共 ${types.length} 个 plan:\n${typeInstructions}`
                        : `目标日期列表:${JSON.stringify(targetDates)};共 1 个 plan，计划类型: ${types[0]} / ${metas[0]?.label || '训练计划'}`),
                `训练阶段: ${prefs.customStageLabel || prefs.stage || 'unset'}`,
                `设计偏好装备: ${prefEquipment.join(', ') || '无'}`,
                `健康档案装备偏好: ${profileEquipment.join(', ') || '无'}`,
                `最终可用装备池: ${allEquipment.join(', ') || '无'}`,
                `本次选中训练病症: ${JSON.stringify(conditionTargets.target)}`,
                `未选中病症安全限制: ${JSON.stringify(conditionTargets.safetyOnly)}`,
                `检查结果证据/安全背景: ${JSON.stringify(conditionTargets.examEvidence || [])}`,
                `训练计划策略上下文: ${JSON.stringify(policyContext?.summary || policyContext || {})}`,
                currentRx.length ? `首个目标日当前有效处方（优先于旧计划、历史和动作库）: ${JSON.stringify(currentRx)}` : '',
                library.length ? `动作库候选（不是处方，不代表做过）: ${JSON.stringify(library)}` : '',
                `目标当前计划完整摘要: ${JSON.stringify(currentTargetPlans)}`,
                `漏练补偿候选: ${JSON.stringify(missedCandidates)}`,
                `计划调整偏好约束: ${JSON.stringify(adjustmentPrefs)}`,
                `今日已完成运动摘要（含中途停止记录，不等于整场完成）: ${JSON.stringify(todayCompleted)}`,
                pastWorkouts.length ? `${rangeLabel}实际训练记录（优先保留中止或不适，与计划分开）: ${JSON.stringify(summarizeActualWorkoutHistory(this, pastWorkouts))}` : '',
                `近6个版本康复中心处方: ${JSON.stringify(rehabWeekly)}`,
                `处方动作标准库: ${JSON.stringify(prescriptionCatalog)}`,
                unclassifiedBodyParts.length ? `待分类部位的处方动作: ${JSON.stringify(unclassifiedBodyParts)}` : '',
                '处方动作标准库规则: 生成动作时优先使用 displayName；来自处方动作标准库或近6个版本处方的动作必须原样回填 prescriptionActionId，非处方动作留空；aliases 只是识别同一动作的历史写法；linkedActionId 表示可参考普通动作库参数；regression/progression 表示退阶/进阶，只能按疼痛、RPE 和用户反馈选择。不要把关联动作当成合并动作。',
                `选中病症相关处方强规则: ${JSON.stringify(rehabByCondition.target)}`,
                `其他病症处方安全限制: ${JSON.stringify(rehabByCondition.safetyOnly)}`,
                `诊断/处方部位约束: ${JSON.stringify(bodyPartConstraints)}`,
                '康复处方规则: 以当日有效状态为准。hard_block 不得进入建议执行清单；待确认、观察或缺剂量不得自动加量。历史处方仅作背景，不覆盖当前状态。',
                '冲突优先级: 安全/健康禁忌/疼痛阈值 > 当日有效处方 > 当前计划与实际训练记录 > 用户临时目标。',
                userSpecRule,
                preselectRule,
                `${rangeLabel}对应类型计划摘要${allPlansTruncationNotice}: ${JSON.stringify(recentPlans)}`,
                futurePlansSummary.length ? `未来计划排期摘要: ${JSON.stringify(futurePlansSummary)}` : '',
                `健康档案: ${JSON.stringify(profile)}`,
                `目标类型: ${String(this.db.health?.dietGoal?.goalType || this.db.health?.goalType || '')}`,
                prefTagsStr ? `偏好参数:\n${prefTagsStr}` : '',
                `用户补充: ${userText || '无'}`
            ].filter(Boolean).join('\n');
        },

        async openPlanAiSheet(mode = 'today', typesInput = '', from = null, scope = null) {
            const nav = window.navStack;
            const route = window.ui?._navigationToken;
            const valid = () => window.ui?._navigationToken === route && (!from || (from.picker?.isConnected && this._activeModalEl === from.picker && nav?.top?.() === from.entry));
            if (!valid()) return false;
            try { await window.loadAppCss?.('69-tide-plan-ai'); } catch (error) {
                window.errorBus?.report?.('plan-ai.styles', error);
                if (!from && valid()) window.toast?.show?.('训练计划界面暂时无法打开，请重试。', 'error');
                return false;
            }
            if (!valid()) return false;
            const customDates = scope ? validCustomPlanDates(this, scope.targetDates) : null;
            if (scope && !customDates.length) {
                window.toast?.show?.('生成日期已变化，请重新选择今天或未来的 1–7 天。', 'error');
                return false;
            }
            const draft = this._planAiDraft || {};
            if (customDates) mode = customDates.length > 1 ? 'week' : 'today';
            mode = mode === 'week' ? 'week' : (mode === 'today' ? 'today' : (draft.mode || 'today'));
            const sheet = document.getElementById?.('planAiSheet');
            const body = document.getElementById?.('planAiSheetBody');
            if (!sheet || !body) return from ? false : undefined;
            const types = normalizePlanTypes(typesInput || draft.types || 'rehab');
            const meta = this.planTypeMeta?.(types[0]) || { label: '训练计划', icon: 'event_note' };
            const profile = profileContext(this.db.health?.profile || {});
            const conditionIds = Array.isArray(draft.conditionIds) && draft.conditionIds.length
                ? draft.conditionIds
                : currentSelectedConditionIds(this, profile);
            const state = {
                _planAiTypes: types, _planAiMode: mode, _planAiCustomDates: customDates ? Object.freeze(customDates) : null, _planAiConditionIds: conditionIds, _planAiReplaceIndex: -1,
                _planAiTemporaryConditions: draft.tempConditions ? splitTags(draft.tempConditions) : null,
                _planAiDraft: {
                    ...draft,
                    mode,
                    types,
                    conditionIds: [...conditionIds],
                    tempConditions: draft.tempConditions || '',
                    prompt: draft.prompt || '',
                    startTab: draft.startTab || 'blank',
                    preselectedItems: Array.isArray(draft.preselectedItems) ? draft.preselectedItems : []
                }
            };
            // Prepare the replacement offscreen before removing the original choice or changing its draft.
            const view = Object.assign(from ? Object.create(this) : this, state);
            const target = from ? document.createElement('template') : body;
            const hasPreselect = state._planAiDraft.preselectedItems.length > 0;
            target.innerHTML = `
                <div class="plan-ai-sheet">
                    <div class="plan-sheet-head">
                        <span class="material-symbols-rounded plan-head-icon" aria-hidden="true">${meta.icon}</span>
                        <div><strong>为自己安排训练</strong>
                            <small>选好范围和目标，AI 生成草稿；确认后才保存。</small>
                        </div>
                    </div>
                    <div id="planAiTaskPicker" class="plan-ai-task-picker-top" data-ai-task-picker="${mode === 'week' ? 'plan.week' : 'plan.today'}"></div>
                    <section class="plan-ai-form-group">
                        <div class="plan-ai-condition-head"><span>1 · 训练目标与范围</span><small>目标可多选</small></div>
                        <div id="planAiTypeChipRow" class="plan-ai-chip-row" role="group" aria-label="训练目标">
                            ${this.renderPlanAiTypeChips(types)}
                        </div>
                        <div id="planAiModeChipRow" class="plan-ai-chip-row" role="group" aria-label="生成范围">
                            ${customDates ? '<span class="md-chip active">已选自定义日期</span>' : this.renderPlanAiModeChips(mode)}
                        </div>
                        <div class="plan-ai-condition-head"><small id="planAiRangeHint"></small>
                            ${customDates ? '<small>改日期请取消后返回工作台</small>' : '<button class="plan-ai-draft-clear" type="button" onclick="data.handlePlanAiQuickPrompt(&#39;+ 新建训练计划&#39;)">切换创建方式</button>'}
                        </div>
                    </section>
                    <section class="plan-ai-form-group">
                        <div class="plan-ai-condition-head"><span>2 · 本次训练有什么需求？</span><small>可选</small></div>
                        <div class="md-field">
                            <textarea id="planAiPrompt" rows="3" placeholder=" " oninput="data._syncPlanAiDraftFromDom?.()">${this.escapeHtml(state._planAiDraft.prompt)}</textarea>
                            <label for="planAiPrompt">训练时间、目标、疼痛点、动作要求</label>
                        </div>
                        <div class="plan-ai-chip-row" aria-label="补充要求示例">
                            ${this.planAiQuickPrompts().map((text) => `<button class="md-chip" type="button" onclick="data.handlePlanAiQuickPrompt('${this.escapeHtml(text)}')">${this.escapeHtml(text)}</button>`).join('')}
                        </div>
                    </section>
                    <details class="plan-ai-option-room" ${conditionIds.length || draft.tempConditions ? 'open' : ''}>
                        <summary>康复目标与安全限制 <small>健康档案病症</small></summary>
                        <div class="plan-ai-condition-box">
                            <small>本次选择用于安排训练；其余病症仍作为安全限制。</small>
                            <div id="planAiConditionChipRow" class="plan-ai-chip-row plan-ai-condition-row">
                                ${view.renderPlanAiConditionChips()}
                            </div>
                            <div class="md-field">
                                <input id="planAiTempConditions" type="text" value="${this.escapeHtml(state._planAiDraft.tempConditions)}" placeholder=" " oninput="data._syncPlanAiDraftFromDom?.()">
                                <label for="planAiTempConditions">临时病症/部位（用顿号分隔）</label>
                            </div>
                        </div>
                    </details>
                    <details class="plan-ai-option-room" ${hasPreselect || state._planAiDraft.startTab !== 'blank' ? 'open' : ''}>
                        <summary>从模板或动作开始 <small>可选</small></summary>
                        <div id="planAiDraftBox" class="plan-ai-start-box">
                            ${view.renderPlanAiDraftSection?.() || ''}
                        </div>
                    </details>
                    <div class="plan-ai-pending-panel" id="planAiPendingPanel" hidden>
                        <div class="plan-sheet-head"><span class="material-symbols-rounded plan-head-icon" aria-hidden="true">auto_awesome</span><div>
                            <strong>正在为你制定训练计划</strong><small id="planAiPendingSummary"></small></div></div>
                        <ol aria-label="生成进度">
                            <li data-plan-ai-step="prepare">整理训练信息</li>
                            <li data-plan-ai-step="generate">安排动作</li>
                            <li data-plan-ai-step="validate">核对计划</li>
                        </ol>
                        <small>完成后可查看和修改草稿，不会自动保存。</small>
                    </div>
                    <div class="md-row modal-actions">
                        <div id="planAiStatus" class="plan-ai-status" data-state="">
                            <span id="planAiStatusIcon" class="material-symbols-rounded" aria-hidden="true">auto_awesome</span>
                            <div class="plan-ai-status-copy">
                                <div aria-live="polite" aria-atomic="true"><strong id="planAiStatusTitle">准备就绪</strong><small id="planAiStatusMessage">检查目标，点击生成即可。尚未创建任何计划。</small></div>
                                <details id="planAiStatusDetails" hidden>
                                    <summary id="planAiStatusSummary">为什么没完成？</summary>
                                    <ul id="planAiStatusErrors"></ul>
                                </details>
                                <button id="planAiStatusAction" type="button" class="plan-ai-draft-clear" hidden></button>
                            </div>
                        </div>
                        <div class="plan-ai-actions">
                            <button class="md-btn" type="button" onclick="data.closePlanAiSheet()">取消</button>
                            <button id="planAiDirectPreviewBtn" class="md-btn md-btn-tonal" type="button" onclick="data.openPlanAiDirectPreview?.()" ${hasPreselect && !customDates ? '' : 'hidden'}>直接预览保存</button>
                            <button id="planAiStopBtn" class="md-btn md-btn-tonal" type="button" onclick="data.stopPlanAiGeneration()" hidden>停止生成</button>
                            <button id="planAiSubmitBtn" class="md-btn md-btn-filled" type="button" onclick="data.submitPlanAi()">生成</button>
                        </div>
                    </div>
                </div>`;
            const close = () => {
                const closed = this.closePlanAiSheetInternal();
                if (closed !== false) from?.restoreFocus?.();
                return closed;
            };
            if (from) {
                if (!nav?.replaceTopModal?.(from.entry, 'planAiSheet', close)) return false;
                Object.assign(this, state);
                body.replaceChildren(target.content);
            }
            sheet.classList.remove('hidden');
            sheet.setAttribute('aria-hidden', 'false');
            if (!from) nav?.open?.('modal', 'planAiSheet', close);
            this.refreshPlanAiRangeHint?.();
            void this.mountPlanAiPickerReady?.();
            if (from) return true;
        },

        /**
         * Deterministically ensure AI picker runtime and mount plan.week / plan.today controls.
         * Replaces optional-chain no-op when ai-task-settings is not yet loaded from Today.
         */
        async mountPlanAiPickerReady() {
            const sheet = document.getElementById('planAiSheet');
            const body = document.getElementById('planAiSheetBody');
            if (!sheet || !body || !body.childElementCount) return;

            const generation = (this._planAiPickerMountGeneration = (this._planAiPickerMountGeneration || 0) + 1);
            const taskId = this._planAiMode === 'week' ? 'plan.week' : 'plan.today';

            let host = document.getElementById('planAiTaskPicker');
            if (!host) {
                host = document.createElement('div');
                host.id = 'planAiTaskPicker';
                host.className = 'plan-ai-task-picker-top';
                const head = body.querySelector('.plan-sheet-head');
                const parent = head?.parentElement || body;
                parent.insertBefore(host, head?.nextSibling || body.firstChild);
            }
            host.dataset.aiTaskPicker = taskId;
            host.replaceChildren();
            const loading = document.createElement('div');
            loading.className = 'ai-task-settings-empty';
            loading.textContent = '正在加载模型…';
            host.append(loading);

            const paintError = (message) => {
                if (!host.isConnected) return;
                host.replaceChildren();
                const status = document.createElement('div');
                status.className = 'ai-task-settings-empty is-error';
                status.textContent = message;
                const retry = document.createElement('button');
                retry.type = 'button';
                retry.className = 'md-btn md-btn-tonal plan-ai-picker-retry';
                retry.textContent = '重试';
                retry.addEventListener('click', () => {
                    void this.mountPlanAiPickerReady();
                });
                const manage = document.createElement('button');
                manage.type = 'button';
                manage.className = 'md-btn md-btn-text';
                manage.textContent = '管理供应商';
                manage.addEventListener('click', async () => {
                    if (!window.aiProviderManager && typeof window.loadAppScript === 'function') {
                        await window.loadAppScript('ai-provider-manager').catch(() => {});
                    }
                    window.aiProviderManager?.open?.();
                });
                host.append(status, retry, manage);
            };

            try {
                const ensure = this.ensureAiPickerRuntime || window.data?.ensureAiPickerRuntime;
                if (typeof ensure !== 'function') {
                    throw new Error('AI 模型选择器尚未就绪');
                }
                const { taskSettings } = await ensure.call(this);
                if (generation !== this._planAiPickerMountGeneration) return;
                if (sheet.classList.contains('hidden') || !body.isConnected) return;
                if (typeof taskSettings?.mountPlanAiPicker !== 'function') {
                    throw new Error('AI 模型选择模块未注册');
                }
                taskSettings.mountPlanAiPicker({ force: true });
                this.refreshPlanAiModelHint?.(taskId);
            } catch (error) {
                if (generation !== this._planAiPickerMountGeneration) return;
                window.errorBus?.report?.('plan.aiPicker', error);
                paintError(error?.message || '模型加载失败，请重试');
            }
        },

        refreshPlanAiModelHint(taskId) {
            const status = document.getElementById('planAiStatus');
            if (!status || this._planAiRequestActive || status.dataset.state) return;
            const config = window.ai?.resolveTaskConfig?.(taskId);
            if (config?.enabled === false) {
                status.dataset.modelHint = 'missing';
                this.setPlanAiStatus?.('', '', { title: '先确认训练计划模型',
                    description: '上方模型暂不可用。请选择其他模型，或在供应商管理中检查连接。' });
            } else if (status.dataset.modelHint === 'missing') {
                delete status.dataset.modelHint;
                this.setPlanAiStatus?.('检查目标，点击生成即可。尚未创建任何计划。');
            }
        },

        closePlanAiSheet() {
            return window.navStack?.requestClose?.('modal', 'planAiSheet') || this.closePlanAiSheetInternal();
        },

        closePlanAiSheetInternal() {
            const request = planRequests.get(this);
            planRequests.delete(this);
            request?.controller?.abort();
            this._planAiRequestActive = false;
            this.setPlanAiPending?.(false);
            this._syncPlanAiDraftFromDom?.();
            this._planAiCustomDates = null;
            const sheet = document.getElementById?.('planAiSheet');
            sheet?.classList.add('hidden');
            sheet?.setAttribute('aria-hidden', 'true');
            return true;
        },

        fillPlanAiPrompt(text) {
            const input = document.getElementById?.('planAiPrompt');
            if (input) input.value = text;
            this._syncPlanAiDraftFromDom?.();
        },

        refreshPlanAiTypeChips() {
            const row = document.getElementById?.('planAiTypeChipRow');
            if (row) row.innerHTML = this.renderPlanAiTypeChips(this._planAiTypes || ['rehab']);
            const firstType = normalizePlanTypes(this._planAiTypes || ['rehab'])[0];
            const icon = document.querySelector?.('#planAiSheet .plan-head-icon');
            if (icon) icon.textContent = this.planTypeMeta?.(firstType)?.icon || 'event_note';
            this.refreshPlanAiRangeHint?.();
        },

        togglePlanAiType(type = 'rehab') {
            const allowed = this.planAiTypeOptions();
            if (!allowed.includes(type)) return;
            const set = new Set(normalizePlanTypes(this._planAiTypes || ['rehab']));
            if (set.has(type) && set.size > 1) set.delete(type);
            else set.add(type);
            this._planAiTypes = [...set];
            this._syncPlanAiDraftFromDom?.();
            this.refreshPlanAiTypeChips();
            this.refreshPlanAiDraftUi?.();
        },

        togglePlanAiMode(mode = 'today') {
            if (this._planAiCustomDates) return;
            this._planAiMode = mode === 'week' ? 'week' : 'today';
            this._syncPlanAiDraftFromDom?.();
            this.refreshPlanAiRangeHint?.();
            queryPlanAiPreviewAll('#planAiModeChipRow [data-plan-ai-mode]').forEach((chip) => {
                const active = chip.getAttribute('data-plan-ai-mode') === this._planAiMode;
                chip.classList.toggle('active', active);
                chip.setAttribute('aria-pressed', String(active));
            });
            const host = document.getElementById?.('planAiTaskPicker');
            if (host) {
                host.dataset.aiTaskPicker = this._planAiMode === 'week' ? 'plan.week' : 'plan.today';
                void this.mountPlanAiPickerReady?.();
            }
        },

        refreshPlanAiRangeHint() {
            const dates = this._planAiCustomDates || planAiTargetDates(this, this._planAiMode);
            const count = normalizePlanTypes(this._planAiTypes).length;
            const range = dates.length > 1 ? `${dates[0]} 至 ${dates.at(-1)}` : dates[0];
            setText('planAiRangeHint', range ? `${range} · ${dates.length} 天 · ${count} 类目标` : '');
        },

        handlePlanAiQuickPrompt(text) {
            if (text === '+ 新建训练计划') {
                if (this._planAiCustomDates) {
                    this.setPlanAiStatus?.('改日期请取消后返回工作台重新选择。', 'error');
                    return;
                }
                this.openNewPlanSheet?.();
                return;
            }
            const previous = bodyValue('planAiPrompt').trim();
            const next = previous.split('\n').includes(text) ? previous : [previous, text].filter(Boolean).join('\n');
            this.fillPlanAiPrompt(next);
        },

        setPlanAiStatus(message = '', state = '', details = {}) {
            const el = document.getElementById('planAiStatus');
            if (!el) return;
            if (Array.isArray(details)) details = { errors: details };
            const text = String(message || '');
            const phase = details?.phase || (/格式|修正|补齐|补充缺/.test(text) ? 'repair' : /校验|核对/.test(text) ? 'validate' : 'generate');
            const stages = {
                prepare: ['准备训练资料', '正在整理你的训练目标与历史记录。'],
                generate: ['AI 正在安排训练', '正在接收计划内容，请稍候。你可以随时停止。'],
                repair: ['正在补齐计划', '部分内容未满足要求，正在尝试补齐。'],
                validate: ['正在核对计划', '检查日期、目标和动作安排后再展示草稿。'],
                done: ['计划草稿已生成', '请查看并确认动作与安排，尚未保存。']
            };
            const title = details?.title || (state === 'busy' ? (stages[phase] || stages.generate)[0]
                : state === 'success' ? stages.done[0] : state === 'error' ? '暂未完成计划' : '准备就绪');
            const description = details?.description || (state === 'busy' ? (stages[phase] || stages.generate)[1]
                : text || stages.done[1]);
            const errors = Array.isArray(details?.errors) ? details.errors.slice(0, 15).map(error => String(error || '').slice(0, 240)).filter(Boolean) : [];
            const action = document.getElementById('planAiStatusAction');
            const hasAction = typeof details?.onAction === 'function' && !!details?.actionLabel;
            const same = !hasAction && (!action || action.hidden) && el.dataset.state === state && document.getElementById('planAiStatusTitle')?.textContent === title
                && document.getElementById('planAiStatusMessage')?.textContent === description && !errors.length;
            if (same && document.getElementById('planAiStatusDetails')?.hidden) return;
            el.dataset.state = state || '';
            const step = phase === 'repair' ? 'validate' : phase;
            for (const stage of document.getElementById('planAiPendingPanel')?.querySelectorAll('[data-plan-ai-step]') || []) {
                if (state === 'busy' && stage.dataset.planAiStep === step) stage.setAttribute('aria-current', 'step');
                else stage.removeAttribute('aria-current');
            }
            el.classList.toggle('is-busy', state === 'busy');
            el.classList.toggle('is-error', state === 'error');
            setText('planAiStatusIcon', state === 'busy' ? 'progress_activity' : state === 'error' ? 'info' : state === 'success' ? 'check_circle' : 'auto_awesome');
            setText('planAiStatusTitle', title);
            setText('planAiStatusMessage', description);
            if (action) {
                action.hidden = !hasAction;
                action.textContent = hasAction ? String(details.actionLabel) : '';
                action.onclick = hasAction ? details.onAction : null;
            }
            const disclosure = document.getElementById('planAiStatusDetails');
            const list = document.getElementById('planAiStatusErrors');
            if (disclosure && list) {
                disclosure.hidden = errors.length === 0;
                disclosure.open = errors.length > 0;
                setText('planAiStatusSummary', `查看未完成项目（${errors.length}）`);
                list.replaceChildren(...errors.map(error => {
                    const li = document.createElement('li');
                    li.textContent = error;
                    return li;
                }));
            }
            const btn = document.getElementById('planAiSubmitBtn');
            if (btn && !btn.disabled) btn.textContent = state === 'error' ? '重新生成' : '生成';
        },

        setPlanAiPending(pending) {
            const btn = document.getElementById('planAiSubmitBtn');
            if (!btn) return;
            const stop = document.getElementById('planAiStopBtn');
            const hadFocus = document.activeElement === btn || document.activeElement === stop;
            const form = btn.closest?.('.plan-ai-sheet');
            const footer = btn.closest?.('.modal-actions');
            const pendingPanel = document.getElementById('planAiPendingPanel');
            if (form) {
                form.toggleAttribute('data-plan-ai-pending', Boolean(pending));
                // Freeze the submitted selections and prevent a second preview while
                // the model is working; the scrolling card itself remains scrollable.
                for (const block of form.children) if (block !== footer && block !== pendingPanel) {
                    block.inert = Boolean(pending);
                    block.hidden = Boolean(pending);
                }
                if (pendingPanel) pendingPanel.hidden = !pending;
                if (pending) {
                    setText('planAiPendingSummary', document.getElementById('planAiRangeHint')?.textContent || '');
                    const card = form.closest?.('.md-modal-card');
                    if (card) card.scrollTop = 0;
                }
            }
            if (stop) stop.hidden = !pending;
            btn.disabled = !!pending;
            btn.textContent = pending ? '生成中…' : document.getElementById('planAiStatus')?.dataset.state === 'error' ? '重新生成' : '生成';
            if (pending) this.setPlanAiStatus?.('', 'busy', { phase: 'prepare' });
            if (hadFocus) (pending ? stop : btn)?.focus?.({ preventScroll: true });
        },

        stopPlanAiGeneration() {
            const request = planRequests.get(this);
            if (!request) return;
            planRequests.delete(this);
            request.controller?.abort();
            this._planAiRequestActive = false;
            this.setPlanAiStatus?.('已停止生成。本次输入仍然保留，你可以调整后重新生成。', '', { title: '已停止' });
            this.setPlanAiPending?.(false);
        },

        setPlanAiPreviewIssue(message = '') {
            const alert = queryPlanAiPreview('[data-plan-ai-preview-error]');
            if (!alert) return;
            const text = String(message || '').trim();
            alert.hidden = !text;
            alert.textContent = text;
        },

        syncPlanAiConfirmAllState() {
            this.refreshPlanAiReviewCounts?.();
            const boxes = queryPlanAiPreviewAll('[data-preview-user-confirm]');
            const allBox = queryPlanAiPreview('[data-plan-ai-confirm-all]');
            if (!allBox) return;
            const checkedCount = boxes.filter((box) => box.checked).length;
            allBox.checked = boxes.length > 0 && checkedCount === boxes.length;
            allBox.indeterminate = checkedCount > 0 && checkedCount < boxes.length;
        },

        togglePlanAiConfirmAll(checked) {
            queryPlanAiPreviewAll('[data-preview-user-confirm]').forEach((box) => {
                box.checked = !!checked;
                box.closest?.('.plan-ai-preview-item')?.classList.remove('needs-confirmation');
            });
            this.setPlanAiPreviewIssue?.('');
            this.syncPlanAiConfirmAllState?.();
        },

        clearPlanAiPreviewItemIssue(source) {
            const input = source?.closest ? source : null;
            const itemEl = input?.closest?.('.plan-ai-preview-item');
            if (itemEl && input?.checked) itemEl.classList.remove('needs-confirmation');
            const missing = queryPlanAiPreviewAll('.plan-ai-preview-item.needs-confirmation');
            if (!missing.length) this.setPlanAiPreviewIssue?.('');
            this.syncPlanAiConfirmAllState?.();
        },

        focusPlanAiPreviewItem(target = {}, selected = false) {
            const targetName = planAiPreviewItemName(target);
            const items = queryPlanAiPreviewAll('.plan-ai-preview-item');
            const itemEl = items.find((el) => {
                if (!targetName) return false;
                const name = planAiPreviewElementName(el);
                if (!name) return false;
                return name === targetName || name.includes(targetName) || targetName.includes(name);
            }) || items.find((el) => el.querySelector?.('[data-preview-user-confirm]:not(:checked)')) || null;
            if (!itemEl) return null;
            if (selected) itemEl.tabIndex = -1;
            else itemEl.classList.add('needs-confirmation');
            const day = itemEl.closest?.('.plan-ai-preview-plan')?.querySelector?.('.plan-ai-preview-day');
            if (day) day.open = true;
            const editor = itemEl.querySelector?.('.plan-ai-item-editor');
            if (editor && !target.policy?.blocked) editor.open = true;
            itemEl.scrollIntoView?.({ behavior: selected ? 'auto' : 'smooth', block: 'center', inline: 'nearest' });
            const focusTarget = selected ? itemEl : itemEl.querySelector?.(target.policy?.blocked ? '[aria-label="删除动作"]' : '[data-preview-user-confirm]') || itemEl.querySelector?.('[data-preview-name]');
            focusTarget?.focus?.({ preventScroll: true });
            return itemEl;
        },

        parsePlanAiPayload(rawText, fallbackTypes = 'rehab', targetDate = '') {
            const parsed = parsePlanAiPayloadPure(rawText, buildPlanAiPayloadOptions(this, fallbackTypes, targetDate));
            return stripPlanAiMeta(parsed);
        },

        applyPlanAiBodyParts(plans = [], catalogEntries = []) {
            try {
                const entries = (Array.isArray(plans) ? plans : [])
                    .flatMap((plan) => Array.isArray(plan?.items) ? plan.items : [])
                    .concat(Array.isArray(catalogEntries) ? catalogEntries : [])
                    .filter((item) => Array.isArray(item?.bodyParts) && item.bodyParts.length)
                    .map((item) => ({
                        prescriptionActionId: item.prescriptionActionId || '',
                        name: item.name || '',
                        bodyParts: item.bodyParts
                    }));
                if (!entries.length) return 0;
                const written = window.actionIdentity?.applyAiBodyParts?.(this.db || {}, entries) || 0;
                if (written > 0) this.save?.({ render: false });
                return written;
            } catch (error) {
                window.errorBus?.report?.('plan.aiBodyParts', error);
                return 0;
            }
        },

        validatePlanAiPayload(rawText, fallbackTypes = 'rehab', targetDates = []) {
            const options = buildPlanAiPayloadOptions(this, fallbackTypes, targetDates[0]);
            const validation = stripPlanAiMeta(validatePlanAiPayloadPure(rawText, { ...options, targetDates }));
            if (!validation.ok || !targetDates.length) return validation;
            const types = normalizePlanTypes(fallbackTypes);
            const expected = new Set(targetDates.filter(Boolean).flatMap((date) => types.map((type) => `${date}/${type}`)));
            const found = new Set();
            const errors = [];
            for (const plan of stripPlanAiMeta(parsePlanAiPayloadPure(rawText, options)).plans || []) {
                const key = `${plan.date}/${plan.type || 'rehab'}`;
                if (!expected.has(key)) errors.push(`超出要求的日期或类型:${key}`);
                if (found.has(key)) errors.push(`重复计划:${key}`);
                found.add(key);
            }
            const missing = [...expected].filter((key) => !found.has(key));
            if (missing.length) errors.push(`缺:${missing.join('、')}`);
            if (errors.length) return { ...validation, ok: false, errors };
            return validation;
        },

        async submitPlanAi(mode = '', options = {}) {
            mode = mode || this._planAiMode || 'today';
            mode = mode === 'week' ? 'week' : 'today';
            if (!window.ai?.call) {
                this.setPlanAiStatus?.('AI 模块尚未加载完成，请稍后重试。', 'error');
                window.toast?.show?.('AI 模块尚未加载完成', 'error');
                return;
            }
            const sheet = document.getElementById?.('planAiSheet');
            const trigger = document.getElementById?.('planAiSubmitBtn');
            const route = window.ui?._navigationToken;
            const inView = () => window.ui?._navigationToken === route
                && (!sheet || (trigger?.isConnected && !sheet.classList.contains('hidden')));
            const previous = planRequests.get(this);
            if (!inView() || previous?.current()) return;
            const controller = typeof AbortController === 'function' ? new AbortController() : null;
            const current = () => planRequests.get(this) === request && inView();
            const request = { current, controller };
            const types = normalizePlanTypes(this._planAiTypes);
            const prompt = bodyValue('planAiPrompt').trim();
            const urls = Array.isArray(options?.userProvidedUrls) ? options.userProvidedUrls : (window.searchToolLoop?.urlsFromText?.(prompt) || []);
            this._lastPlanAiPrompt = prompt;
            this._planAiAllowUserPlanMerge = hasUserPlanMergeIntent(prompt);
            const lockedDates = this._planAiCustomDates;
            const targetDates = lockedDates ? validCustomPlanDates(this, lockedDates) : planAiTargetDates(this, mode);
            if (!targetDates.length) {
                this.setPlanAiStatus?.('日期已失效，请返回工作台重新选择日期。', 'error');
                return;
            }
            if (lockedDates) mode = targetDates.length > 1 ? 'week' : 'today';
            const taskId = mode === 'week' ? 'plan.week' : 'plan.today';
            const routeOverride = window.aiRoutingPure?.manualFallbackTarget?.(options?.routeOverride) || null;
            planRequests.set(this, request);
            previous?.controller?.abort();
            this._planAiRequestActive = true;
            try {
                this.setPlanAiPending?.(true);
                if (sheet && !window.focusTrap?.trap) {
                    await this.ensureFocusTrapReady?.();
                    if (!current()) return;
                    if (!window.focusTrap?.trap) {
                        this.setPlanAiStatus?.('预览暂未就绪，请重试。', 'error');
                        return;
                    }
                }
                const rxRevision = this.aiPrescriptionRevision?.();
                const rxIssue = () => this.checkAiPrescriptionRevision?.(rxRevision);
                if (this.checkAiPrescriptionRevision) {
                    const issue = await rxIssue();
                    if (!current()) return;
                    if (issue) { this.setPlanAiStatus?.(issue, 'error'); return; }
                }
                const messages = [
                    { role: 'system', content: '你是训练排程助手，只输出 JSON。' },
                    { role: 'user', content: this.buildPlanAiContext(mode, prompt, types, { targetDates }) }
                ];
                this.setPlanAiStatus?.('正在生成计划…', 'busy', { phase: 'generate', description: '正在结合你的选择和已有训练记录制定草稿。' });
                let text = '';
                let parsed = null;
                let validation = null;
                let requestMeta = null;
                const searchBudget = { limit: 2, remaining: 2, attempts: [] };
                let failureKind = '';
                const slotCount = targetDates.length * types.length;
                for (let attempt = 0; attempt < 2; attempt++) {
                    if (attempt) {
                        this.setPlanAiStatus?.('正在补齐计划…', 'busy', { phase: 'repair', description: '首次返回未满足全部要求，正在重新生成完整草稿。' });
                    }
                    let result;
                    let finishReason = '';
                    let received = false;
                    try {
                        const budget = planAiModelOutputBudget(taskId, routeOverride, planAiOutputBudget(slotCount, attempt));
                        result = await ai.runStream(taskId, messages, budget, (_delta, accumulated, meta) => {
                            if (!current()) return;
                            finishReason = meta?.finishReason || finishReason;
                            if (accumulated && !received) {
                                received = true;
                                this.setPlanAiStatus?.(attempt ? '正在补齐计划…' : '正在接收训练安排…', 'busy', { phase: attempt ? 'repair' : 'generate' });
                            }
                        }, { routeOverride, returnMeta: true, requireCompleteOutput: true, searchBudget, userProvidedUrls: urls, signal: controller?.signal });
                    } catch (error) {
                        if (!current()) return;
                        if (error?.code === 'AI_OUTPUT_BLOCKED') finishReason = 'blocked';
                        else if (error?.code === 'AI_OUTPUT_TRUNCATED') finishReason = 'max_output_tokens';
                        else throw error;
                    }
                    if (!current()) return;
                    if (this.checkAiPrescriptionRevision) {
                        const issue = await rxIssue();
                        if (!current()) return;
                        if (issue) { this.setPlanAiStatus?.(issue, 'error'); return; }
                    }
                    text = typeof result === 'string' ? result : String(result?.text || '');
                    if (result?.meta) {
                        requestMeta = { ...result.meta, searchEvidence: window.searchEvidenceUi?.summary?.([...(requestMeta?.searchEvidence || []), ...(result.meta.searchEvidence || [])], taskId) || [] };
                    }
                    const completion = planAiCompletion(result?.meta?.finishReason || finishReason);
                    if (completion === 'blocked') {
                        this.setPlanAiStatus?.('模型未返回可用计划。', 'error', { title: '模型停止了生成', description: '请调整补充要求，或选择其他模型重试。原计划未修改。', retry: true });
                        return;
                    }
                    if (completion === 'truncated') {
                        failureKind = 'truncated';
                        validation = { ok: false, errors: [] };
                    } else if (!text.trim()) {
                        failureKind = 'empty';
                        validation = { ok: false, errors: [] };
                    } else {
                        this.setPlanAiStatus?.('正在核对计划…', 'busy', { phase: 'validate', description: '检查日期、训练类型和动作是否齐全。' });
                        validation = this.validatePlanAiPayload(text, types, targetDates);
                        failureKind = 'validation';
                    }
                    if (validation.ok) break;
                    if (attempt < 1) {
                        const issues = validation.errors?.slice(0, 15).map((issue) => truncate(issue, 280)).join('；');
                        messages.push({
                            role: 'user',
                            content: `首次输出${completion === 'truncated' ? '达到长度上限' : !text.trim() ? '为空' : '不完整'}。请重新输出本次目标日期及类型的完整计划，务必简明，不要遗漏组合。${issues ? '需要修正：' + issues : ''}`
                        });
                    }
                }
                if (!validation?.ok) {
                    const errors = failureKind === 'validation' ? planAiValidationFeedback(validation?.errors, this) : [];
                    const description = failureKind === 'truncated'
                        ? (lockedDates ? '模型输出达到长度上限，补齐后仍不完整。可减少目标类型，回工作台缩短日期范围，或更换模型。' : '模型输出达到长度上限，补齐后仍不完整。可减少一次生成的类型、改成今日计划，或换用支持长输出的模型。')
                        : failureKind === 'empty'
                            ? '模型两次都未返回内容。请检查当前模型或换用其他模型。'
                            : '已尝试补齐一次，仍有计划要求未满足。可查看原因，调整范围或切换模型后重试。';
                    this.setPlanAiStatus?.('计划尚未生成完整。', 'error', { title: '还差一步，计划未保存', description: description + ' 原计划未修改。', errors, retry: true });
                    return;
                }
                parsed = this.parsePlanAiPayload(text, types, targetDates[0]);
                if (!parsed.ok) {
                    this.setPlanAiStatus?.('无法读取模型返回的计划。', 'error', { title: '计划内容暂不可用', description: '请调整补充要求或切换模型重试。原计划未修改。', retry: true });
                    return;
                }
                const preselected = Array.isArray(this._planAiDraft?.preselectedItems) ? clone(this._planAiDraft.preselectedItems) : [];
                if (preselected.length) this.mergePreselectedIntoAiPlans?.(parsed.plans, preselected, types);
                if (requestMeta) this._lastPlanAiMeta = requestMeta;
                this.setPlanAiStatus?.('计划草稿已生成，请在预览中确认。', 'success', { phase: 'done' });
                if (Array.isArray(parsed.warnings) && parsed.warnings.length) {
                    const head = parsed.warnings.slice(0, 3).join('；');
                    window.toast?.show?.(`AI 漏填字段已用默认值补全：${head}${parsed.warnings.length > 3 ? '…' : ''}`, 'info', 5200);
                }
                this.applyPlanAiBodyParts(parsed.plans, parsed.bodyPartCatalog);
                this.previewPlanAiPlans(parsed.plans, { rxRevision });
            } catch (error) {
                if (!current()) return;
                const message = planAiRequestFeedback(error);
                const fallbackTarget = error?.aiFallback?.taskId === taskId
                    ? window.aiRoutingPure?.manualFallbackTarget?.(error.aiFallback.target)
                    : null;
                let retried = false;
                const retry = fallbackTarget ? {
                    action: '使用备用模型重试',
                    onAction: () => {
                        if (retried || !inView()) return;
                        retried = true;
                        return this.submitPlanAi(mode, { routeOverride: fallbackTarget, userProvidedUrls: urls });
                    }
                } : undefined;
                this.setPlanAiStatus?.(`生成失败：${message}`, 'error', { title: '暂时无法生成训练计划', description: message + ' 本次未修改原计划，可保留当前选择和补充要求后重试。', retry: true, ...(retry ? { actionLabel: retry.action, onAction: retry.onAction } : {}) });
            } finally {
                if (planRequests.get(this) === request) {
                    if (inView()) this.setPlanAiPending?.(false);
                    planRequests.delete(this);
                    this._planAiRequestActive = false;
                }
            }
        },

        mergePreselectedIntoAiPlans(plans = [], preselected = [], types = ['rehab']) {
            if (!Array.isArray(plans) || !plans.length || !Array.isArray(preselected) || !preselected.length) return;
            const sanitize = window.planPolicy?.sanitizeGeneratedPlans;
            const shareIdentity = window.planPolicy?.tasksShareIdentity;
            const primaryPlan = plans.find((p) => (p.type || 'rehab') === (types[0] || 'rehab')) || plans[0];
            preselected.forEach((pre) => {
                let annotated = clone(pre);
                if (sanitize) {
                    const check = sanitize([{
                        date: primaryPlan.date,
                        type: primaryPlan.type || 'rehab',
                        items: [clone(pre)]
                    }], {
                        db: this.db || {},
                        activeRecords: this.activeRecords?.bind(this),
                        sourcePlans: this.activeRecords?.(this.db?.dailyPlans || []) || [],
                        types,
                        ensureTaskShape: (it) => it,
                        keepBlockedAsConfirm: true,
                        respectUserOverride: true
                    });
                    annotated = (check?.[0]?.items || []).find((it) => (shareIdentity ? shareIdentity(it, pre) : it.name === pre.name)) || annotated;
                }
                const idx = primaryPlan.items.findIndex((it) => (shareIdentity ? shareIdentity(it, pre) : String(it.name || '').trim() === String(pre.name || '').trim()));
                const preMissing = Boolean(pre.invalidSpec || pre.policy?.missingDose || annotated?.policy?.missingDose);
                const risky = Boolean(annotated?.policy?.blocked || annotated?.policy?.riskConfirmRequired);
                if (risky || preMissing) {
                    const mergedRisk = {
                        ...(idx >= 0 ? primaryPlan.items[idx] : {}),
                        ...annotated,
                        ...(preMissing ? { spec: null, partialSpec: { ...(annotated?.partialSpec || {}), ...(pre.partialSpec || {}), ...(pre.spec && typeof pre.spec === 'object' ? pre.spec : {}) }, invalidSpec: true } : {}),
                        requiresUserConfirm: true,
                        userConfirmed: false,
                        policy: { ...(annotated?.policy || {}), ...(pre.policy || {}), ...(preMissing ? { missingDose: true } : {}) }
                    };
                    if (idx >= 0) primaryPlan.items[idx] = mergedRisk;
                    else primaryPlan.items.push(mergedRisk);
                    return;
                }
                if (idx >= 0) {
                    primaryPlan.items[idx] = {
                        ...primaryPlan.items[idx],
                        category: pre.category || primaryPlan.items[idx].category,
                        spec: clone(pre.spec),
                        userOverride: true,
                        policy: { ...(primaryPlan.items[idx].policy || {}), ...(pre.policy || {}) }
                    };
                } else {
                    primaryPlan.items.push({ ...clone(pre), userOverride: true });
                }
            });
        },

        previewPlanAiPlans(plans = [], options = {}) {
            if (!options.skipSanitize) this._planAiPreviewRxRevision = options.rxRevision ?? this.aiPrescriptionRevision?.();
            if (!options.skipSanitize && window.planPolicy?.sanitizeGeneratedPlans) {
                plans = window.planPolicy.sanitizeGeneratedPlans(plans, {
                    db: this.db || {},
                    activeRecords: this.activeRecords?.bind(this),
                    sourcePlans: this.activeRecords?.(this.db?.dailyPlans || []) || [],
                    types: normalizePlanTypes(this._planAiTypes || plans.map((plan) => plan.type || 'rehab')),
                    ensureTaskShape: (item) => item,
                    keepBlockedAsConfirm: true,
                    respectUserOverride: true
                });
            }
            this._pendingPlanAiPlans = plans;
            this._pendingPlanAiDraftOrigin = options.draftOrigin || plans[0]?.draftOrigin || '';
            const allItems = plans.flatMap((plan) => Array.isArray(plan.items) ? plan.items : []);
            const confirmItems = allItems.filter((item) => {
                const missing = Boolean(item.invalidSpec || item.policy?.missingDose || !item.spec);
                return !item.policy?.blocked && Boolean(item.policy?.riskConfirmRequired || (item.requiresUserConfirm && !missing));
            });
            const confirmCount = confirmItems.length;
            const missingCount = allItems.filter(item => !item.policy?.blocked && (item.invalidSpec || item.policy?.missingDose || !item.spec)).length;
            const days = new Set(plans.map(plan => plan.date)).size;
            const types = new Set(plans.map(plan => plan.type || 'rehab')).size;
            const allConfirmed = confirmCount > 0 && confirmItems.every((item) => item.userConfirmed === true);
            const blockedItems = allItems.filter((item) => item.policy?.blocked);
            const initialIssue = options.issue?.message || (blockedItems.length
                ? `当前处方禁止执行：${blockedItems.map(planAiPreviewItemName).filter(Boolean).join('、')}。请从本次计划删除，不能通过勾选恢复。`
                : '');
            let localPilot = false;
            try { localPilot = window.sessionStorage.getItem('rehab_sol_local_schedule_pilot') === 'enabled'; } catch {}
            const saveButton = queryPlanAiPreview('[data-plan-ai-confirm-save]');
            const prior = saveButton?.closest?.('.md-modal');
            const owner = ownedPreview(this, prior);
            if (owner) localPilot = owner.localPilot;
            const customDates = owner?.customDates || this._planAiCustomDates;
            const openDays = new Set();
            if (owner) for (const entry of prior.querySelectorAll('.plan-ai-preview-plan')) {
                if (entry.querySelector('.plan-ai-preview-day')?.open) {
                    openDays.add(`${entry.querySelector('[data-preview-date]')?.value}/${entry.querySelector('.plan-ai-preview-type')?.textContent}`);
                }
            }
            const content = {
                title: '核对训练草稿',
                icon: 'auto_awesome',
                bodyHtml: `<div class="plan-ai-preview">
                    <div class="plan-ai-review-overview">
                        <strong>计划尚未保存</strong>
                        <p><span data-plan-ai-review-days>${days} 天</span><span>${types} 类目标</span><span data-plan-ai-review-actions>${allItems.length} 个动作</span></p>
                        <small data-plan-ai-review-notice>${blockedItems.length ? `${blockedItems.length} 个禁止执行动作须删除。 ` : ''}${missingCount ? `${missingCount} 个动作剂量待补齐。 ` : ''}${confirmCount ? `${confirmCount} 个风险项需核对。` : '可逐日查看并修改训练内容。'}</small>
                    </div>
                    <div class="plan-ai-preview-error" data-plan-ai-preview-error role="alert" hidden></div>
                    ${confirmCount ? `<label class="plan-ai-confirm-all">
                        <input type="checkbox" data-plan-ai-confirm-all onchange="data.togglePlanAiConfirmAll(this.checked)" ${allConfirmed ? 'checked' : ''}>
                        <span><strong>我已核对所有待确认动作</strong><small>共 ${confirmCount} 个动作需要确认；勾选将同步确认对应风险项，禁止动作和缺失剂量仍需处理。</small></span>
                    </label>` : ''}
                    ${plans.map((plan, planIndex) => {
                        const typeLabel = this.planTypeMeta?.(plan.type)?.label || plan.type || '训练计划';
                        const issueCount = plan.items.filter(item => item.policy?.blocked || item.invalidSpec || item.policy?.missingDose || !item.spec || (item.requiresUserConfirm && !item.userConfirmed)).length;
                        const isOpen = planIndex === 0 || openDays.has(`${plan.date}/${typeLabel}`) || plan.items.some(item => item.policy?.blocked || item.invalidSpec || item.policy?.missingDose || !item.spec);
                        return `
                        <section class="plan-ai-preview-plan" data-plan-index="${planIndex}" data-draft-origin="${this.escapeHtml(plan.draftOrigin || options.draftOrigin || '')}">
                            <details class="plan-ai-preview-day" ${isOpen ? 'open' : ''}>
                                <summary><span><strong data-plan-ai-review-date>${this.escapeHtml(plan.date)}</strong> · <span class="plan-ai-preview-type">${this.escapeHtml(typeLabel)}</span></span>
                                    <small data-plan-ai-review-day-count>${plan.items.length} 个动作${issueCount ? ` · 待核对 ${issueCount}` : ''}</small>
                                </summary>
                                <div class="plan-ai-preview-plan-head">
                                    <div class="md-field">
                                        <input type="date" data-preview-date ${customDates ? 'readonly' : ''} aria-label="计划日期" value="${this.escapeHtml(plan.date)}" placeholder=" ">
                                        <label>日期</label>
                                    </div>
                                    <button class="md-icon-btn" type="button" onclick="data.addPlanAiPreviewItem(${planIndex})" aria-label="添加动作"><span class="material-symbols-rounded">add</span></button>
                                </div>
                                <div class="md-field">
                                    <input type="text" data-preview-notes aria-label="计划备注" value="${this.escapeHtml(plan.notes || '')}" placeholder=" ">
                                    <label>备注（可选）</label>
                                </div>
                                <div class="plan-ai-preview-items">
                                    ${plan.items.map((item, itemIndex) => this.renderPlanAiPreviewItem(planIndex, itemIndex, item, { open: plans.length === 1 && plan.items.length === 1 })).join('')}
                                </div>
                            </details>
                        </section>`;
                    }).join('')}
                </div>`,
                actionsHtml: `
                    <button class="md-btn" type="button" data-modal-close>取消</button>
                    <button class="md-btn md-btn-filled" type="button" data-plan-ai-confirm-save ${localPilot ? 'disabled' : 'onclick="data.confirmPlanAiPlans(this.dataset.force === \'true\')"'}>保存计划</button>
                `,
                onMount: (modal) => {
                    const panel = modal.querySelector('.plan-ai-preview');
                    panel?.addEventListener('input', (event) => this.refreshPlanAiPreviewReadout?.(event.target));
                    panel?.addEventListener('change', (event) => this.refreshPlanAiPreviewReadout?.(event.target));
                    if (!previewOwners.has(modal)) {
                        const nav = window.navStack;
                        const preview = nav?.top?.();
                        if (preview?.type === 'modal') previewOwners.set(modal, { preview, sheet: nav.stack.at(-2), localPilot, customDates });
                    }
                    if (!localPilot) return;
                    const button = modal.querySelector('[data-plan-ai-confirm-save]');
                    import('./src/features/profile/training-schedule-preflight.js').then(({ mountTrainingSchedulePreflight }) => {
                        if (button?.isConnected && panel?.isConnected) mountTrainingSchedulePreflight(this, button, panel, window);
                    }).catch(() => {
                        if (button?.isConnected && panel?.isConnected) this.setPlanAiPreviewIssue?.('无法打开本机时间审核，请关闭预览后重试。');
                    });
                }
            };
            const body = owner && prior.querySelector('.md-modal-body');
            if (body) {
                // Validation or draft edits repaint the current preview, not another history entry.
                body.innerHTML = content.bodyHtml;
                saveButton.dataset.force = '';
                saveButton.textContent = '保存计划';
                saveButton.disabled = localPilot;
                content.onMount(prior);
            } else this._openModal?.(content);
            this.syncPlanAiConfirmAllState?.();
            if (initialIssue) {
                this.setPlanAiPreviewIssue?.(initialIssue);
                this.focusPlanAiPreviewItem?.(options.issue?.item || blockedItems[0] || { name: options.issue?.itemName || '' });
            }
        },

        renderPlanAiPreviewItem(planIndex, itemIndex, item = {}, ui = {}) {
            const blocked = Boolean(item.policy?.blocked);
            const rxDose = blocked ? null : item.prescriptionDose;
            const fixed = rxDose?.spec || rxDose?.partialSpec;
            const draftDose = item._previewRxInput;
            // Carry only local edits for the same prescription; prescribed values win.
            const partial = rxDose && draftDose?.revision === rxDose.revision
                ? { ...draftDose.spec, ...item.partialSpec, ...fixed }
                : (item.partialSpec || item.spec || {});
            const pMode = String(partial.mode || 'reps');
            const pHold = pMode === 'hold' || pMode === 'alt-hold';
            const missingDose = Boolean(
                item.invalidSpec
                || item.policy?.missingDose
                || !item.spec
                || Number(item.spec.sets || 0) < 1
                || (pHold ? Number(item.spec.work || 0) <= 0 : (Number(item.spec.reps || 0) <= 0 && Number(item.spec.work || 0) <= 0))
            );
            const exactRxSpec = rxDose && (rxDose.spec || item.spec);
            const coerced = (missingDose || exactRxSpec) ? null : coerceAiSpec(item, { preserveUserValues: Boolean(item.userOverride) });
            const spec = exactRxSpec || coerced?.spec || {
                sets: Number(partial.sets || 0) >= 1 ? clampInt(partial.sets) : '',
                reps: Number(partial.reps || 0) > 0 ? clampInt(partial.reps) : '',
                work: Number(partial.work || 0) > 0 ? clampInt(partial.work) : '',
                repRest: hasSpecNum(partial.repRest) ? clampInt(partial.repRest) : 0,
                actionRest: hasSpecNum(partial.actionRest) ? clampInt(partial.actionRest) : 45,
                ...(hasSpecNum(partial.groupRest) ? { groupRest: clampInt(partial.groupRest) } : {}),
                isAlt: Boolean(partial.isAlt || pMode.startsWith('alt-')),
                mode: partial.mode || 'reps',
                weight: partial.weight,
                weightUnit: partial.weightUnit,
                targetRpe: partial.targetRpe
            };
            const autoSet = new Set(item.autoFilled || []);
            const af = (field) => autoSet.has(field) ? ' data-auto-filled' : '';
            const category = normalizeAiCategory(item.category || item.phase);
            const itemMeta = planActionChoiceMeta(item);
            const originalReason = item.aiReasoning || '';
            const riskConfirmRequired = !blocked && Boolean(item.policy?.riskConfirmRequired || (item.requiresUserConfirm && !missingDose));
            const mustKeep = Boolean(item.policy?.mustKeep || item.mustKeep);
            const modeLabels = {
                reps: '计次',
                hold: '计时保持',
                'alt-reps': '双侧计次',
                'alt-hold': '双侧计时'
            };
            const weightUnit = /^(?:kg|lb|band)$/.test(spec.weightUnit) ? spec.weightUnit : (rxDose?.spec ? '' : 'kg');
            const weight = Number(spec.weight) > 0 ? Math.round(Number(spec.weight) * 100) / 100 : '';
            const targetRpe = Number(spec.targetRpe) >= 1 && Number(spec.targetRpe) <= 10
                ? Math.round(Number(spec.targetRpe) * 10) / 10 : '';
            const doseNote = rxDose?.spec ? '按当前处方执行，剂量不能在计划中修改。'
                : fixed ? '已明确的剂量以当前处方为准，只能补填未指定的项目。'
                    : '';
            const doseNoteId = `planAiRxDose-${planIndex}-${itemIndex}`;
            const lock = (field, attribute = 'readonly') => (rxDose?.spec || (fixed && Object.hasOwn(fixed, field)))
                ? ` ${attribute} aria-describedby="${doseNoteId}"`
                : '';
            const metaAttrs = [
                ['data-original-name', item.name || ''],
                ['data-original-category', category],
                ['data-original-spec', missingDose ? 'missing' : planActionSpecFingerprint(spec)],
                ['data-original-reason', originalReason],
                ['data-original-user-override', item.userOverride ? 'true' : 'false'],
                ['data-missing-dose', missingDose ? 'true' : 'false'],
                ['data-preview-blocked', blocked ? 'true' : 'false'],
                ['data-rx-dose-revision', item.prescriptionDose?.revision || ''],
                ['data-must-keep', mustKeep ? 'true' : 'false'],
                ['data-risk-confirm', riskConfirmRequired ? 'true' : 'false'],
                ['data-choice-source', item.policy?.source || ''],
                ['data-preview-group-rest', hasSpecNum(spec.groupRest) ? String(spec.groupRest) : ''],
                ['data-preview-action-key', itemMeta.actionKey || ''],
                ['data-preview-canonical-name', itemMeta.canonicalName || item.name || ''],
                ['data-preview-progression-group', itemMeta.progressionGroup || ''],
                ['data-preview-progression-level', itemMeta.progressionLevel || ''],
                ['data-preview-chain-id', itemMeta.chainId || ''],
                ['data-preview-source-action-id', item.sourceActionId || ''],
                ['data-preview-prescription-action-id', item.prescriptionActionId || '']
            ].map(([key, value]) => `${key}="${this.escapeHtml(value)}"`).join(' ');
            const confirmLabel = item.policy?.source === 'prescription' || item.prescriptionActionId ? '确认医嘱' : '确认非医嘱建议';
            const actualHold = String(spec.mode || pMode).endsWith('hold');
            const count = Number(actualHold ? spec.work : spec.reps);
            const countText = missingDose || Number(spec.sets) <= 0 || !(count > 0)
                ? '剂量待核对' : `${spec.sets} 组 × ${count} ${actualHold ? '秒' : '次'}`;
            return `<div class="plan-ai-preview-item ${missingDose ? 'is-missing-dose' : ''}" data-item-index="${itemIndex}" ${metaAttrs}>
                <details class="plan-ai-item-editor" ${ui.open || missingDose || item.userOverride ? 'open' : ''}>
                    <summary><span><strong data-plan-ai-item-name>${this.escapeHtml(item.name || '未命名动作')}</strong><small data-plan-ai-item-dose>${this.escapeHtml(countText)}</small></span><span class="material-symbols-rounded" aria-hidden="true">edit</span></summary>
                    <div class="plan-ai-item-fields">
                <div class="md-field plan-ai-preview-name">
                    <input type="text" data-preview-name value="${this.escapeHtml(item.name || '')}" placeholder=" " autocomplete="off" oninput="data.renderPlanActionSuggestions(this)" onfocus="data.renderPlanActionSuggestions(this)">
                    <label>动作</label>
                </div>
                <div class="plan-action-suggestions" data-plan-action-suggestions></div>
                ${doseNote ? `<small class="plan-ai-preview-name md-field-helper" id="${doseNoteId}" data-preview-rx-dose-note>${doseNote}</small>` : ''}
                <div class="md-field plan-ai-preview-category">
                    <select data-preview-category>
                        ${[
                            ['warmup', '热身'],
                            ['main', '主训练'],
                            ['cooldown', '拉伸']
                        ].map(([value, label]) => `<option value="${value}" ${category === value ? 'selected' : ''}>${label}</option>`).join('')}
                    </select>
                    <label>阶段</label>
                </div>
                <div class="md-field plan-ai-preview-mode">
                    <select data-preview-mode${lock('mode', 'disabled')} onchange="const alt=this.closest('.plan-ai-preview-item')?.querySelector('[data-preview-is-alt]');if(alt&&!alt.disabled)alt.checked=this.value.startsWith('alt-')">
                        ${VALID_MODES.map((m) => `<option value="${m}" ${spec.mode === m ? 'selected' : ''}>${modeLabels[m] || m}</option>`).join('')}
                    </select>
                    <label>模式</label>
                </div>
                <div class="plan-ai-preview-spec">
                    <div class="md-field"${af('sets')}><input type="number" min="1" data-preview-sets value="${missingDose ? spec.sets : Number(spec.sets || 3)}" placeholder=" "${lock('sets')}><label>组数</label></div>
                    <div class="md-field"${af('reps')}><input type="number" min="0" data-preview-reps value="${missingDose ? spec.reps : Number(spec.reps || 0)}" placeholder=" "${lock('reps')}><label>每组次数</label></div>
                    <div class="md-field"${af('work')}><input type="number" min="0" data-preview-work value="${missingDose ? spec.work : Number(spec.work || 0)}" placeholder=" "${lock('work')}><label>每次秒数</label></div>
                    <div class="md-field"${af('repRest')}><input type="number" min="0" data-preview-rep-rest value="${Number(spec.repRest ?? 0)}" placeholder=" "${lock('repRest')}><label>次间休息</label></div>
                    <div class="md-field"${af('actionRest')}><input type="number" min="0" data-preview-rest value="${Number(spec.actionRest ?? 45)}" placeholder=" "${lock('actionRest')}><label>组间休息</label></div>
                    <div class="md-field"><input type="number" min="0" step="0.5" data-preview-weight value="${weight}" placeholder=" "${lock('weight')}><label>目标负荷(可选)</label></div>
                    <div class="md-field"><select data-preview-weight-unit${lock('weightUnit', 'disabled')}>${weightUnit ? '' : '<option value="" selected>未指定</option>'}<option value="kg" ${weightUnit === 'kg' ? 'selected' : ''}>kg</option><option value="lb" ${weightUnit === 'lb' ? 'selected' : ''}>lb</option><option value="band" ${weightUnit === 'band' ? 'selected' : ''}>弹力带档</option></select><label>负荷单位</label></div>
                    <div class="md-field"><input type="number" min="1" max="10" step="0.5" data-preview-target-rpe value="${targetRpe}" placeholder=" "${lock('targetRpe')}><label>目标费力程度 RPE</label></div>
                    <label class="plan-ai-preview-alt"><input type="checkbox" data-preview-is-alt ${spec.isAlt ? 'checked' : ''}${lock('isAlt', 'disabled') || lock('mode', 'disabled')}><span>双侧交替</span></label>
                </div>
                <div class="md-field plan-ai-preview-reason">
                    <input type="text" data-preview-reason value="${this.escapeHtml(item.aiReasoning || '')}" placeholder=" ">
                    <label>理由</label>
                </div>
                    </div>
                </details>
                <div class="plan-ai-dose-badge"${missingDose || blocked ? '' : ' hidden'}>${blocked ? '当前处方禁止执行 · 请删除' : `待补充剂量 · ${mustKeep ? '必留医嘱（需补齐后保存）' : '请补齐剂量或删除'}`}</div>
                ${riskConfirmRequired ? `<label class="plan-ai-preview-confirm"><input type="checkbox" data-preview-user-confirm onchange="data.clearPlanAiPreviewItemIssue?.(this)" ${item.userConfirmed ? 'checked' : ''}><span>${this.escapeHtml(confirmLabel)}</span></label>` : ''}
                <button class="md-icon-btn" type="button" onclick="data.deletePlanAiPreviewItem(${planIndex}, ${itemIndex})" aria-label="删除动作"><span class="material-symbols-rounded">delete</span></button>
            </div>`;
        },

        refreshPlanAiReviewCounts() {
            const panel = queryPlanAiPreview('.plan-ai-preview');
            if (!panel?.querySelectorAll) return;
            const issues = { blocked: 0, missing: 0, confirm: 0 };
            for (const day of panel.querySelectorAll('.plan-ai-preview-plan')) {
                let dayIssues = 0;
                const items = [...day.querySelectorAll('.plan-ai-preview-item')];
                for (const item of items) {
                    if (item.dataset.previewBlocked === 'true') { issues.blocked++; dayIssues++; }
                    else if (item.dataset.missingDose === 'true') { issues.missing++; dayIssues++; }
                    else {
                        const confirmation = item.querySelector('[data-preview-user-confirm]');
                        if (confirmation && !confirmation.checked) { issues.confirm++; dayIssues++; }
                    }
                }
                const count = day.querySelector('[data-plan-ai-review-day-count]');
                if (count) count.textContent = `${items.length} 个动作${dayIssues ? ` · 待核对 ${dayIssues}` : ''}`;
            }
            const notice = panel.querySelector('[data-plan-ai-review-notice]');
            if (notice) notice.textContent = [
                issues.blocked ? `${issues.blocked} 个禁止执行动作须删除。` : '',
                issues.missing ? `${issues.missing} 个动作剂量待补齐或核对。` : '',
                issues.confirm ? `${issues.confirm} 个风险项需核对。` : ''
            ].filter(Boolean).join(' ') || '可逐日查看并修改训练内容。';
        },

        refreshPlanAiPreviewReadout(source) {
            const item = source?.closest?.('.plan-ai-preview-item');
            const day = source?.closest?.('.plan-ai-preview-plan');
            const panel = source?.closest?.('.plan-ai-preview');
            if (!panel) return;
            if (item) {
                const read = field => item.querySelector(`[data-preview-${field}]`)?.value || '';
                const mode = read('mode');
                const hold = mode.endsWith('hold');
                const count = read(hold ? 'work' : 'reps');
                const name = item.querySelector('[data-plan-ai-item-name]');
                const dose = item.querySelector('[data-plan-ai-item-dose]');
                if (name) name.textContent = read('name') || '未命名动作';
                if (dose) dose.textContent = Number(read('sets')) > 0 && Number(count) > 0
                    ? `${read('sets')} 组 × ${count} ${hold ? '秒' : '次'}` : '剂量待补充';
            }
            if (day) {
                const date = day.querySelector('[data-plan-ai-review-date]');
                if (date) date.textContent = day.querySelector('[data-preview-date]')?.value || '请选择日期';
            }
            const unique = new Set([...panel.querySelectorAll('[data-preview-date]')].map(el => el.value).filter(Boolean));
            const days = panel.querySelector('[data-plan-ai-review-days]');
            if (days) days.textContent = `${unique.size} 天`;
        },

        addPlanAiPreviewItem(planIndex) {
            const current = this.collectPlanAiPreviewPlans?.();
            const plans = current?.length ? current : (Array.isArray(this._pendingPlanAiPlans) ? this._pendingPlanAiPlans : []);
            const plan = plans[planIndex];
            if (!plan) return;
            plan.items = Array.isArray(plan.items) ? plan.items : [];
            plan.items.push({
                name: '新训练动作',
                category: 'main',
                spec: { sets: 3, reps: 12, work: 3, repRest: 0, actionRest: 45, isAlt: false, mode: 'reps' },
                cooldownRefs: [],
                aiReasoning: '',
                durationEstHint: '',
                status: 'todo',
                doneSets: 0,
                userOverride: true,
                excludeFromPr: true,
                requiresUserConfirm: false,
                policy: { source: 'user-preview' }
            });
            this.previewPlanAiPlans(plans, { rxRevision: this._planAiPreviewRxRevision });
        },

        deletePlanAiPreviewItem(planIndex, itemIndex) {
            const current = this.collectPlanAiPreviewPlans?.();
            const plans = current?.length ? current : (Array.isArray(this._pendingPlanAiPlans) ? this._pendingPlanAiPlans : []);
            const plan = plans[planIndex];
            if (!plan?.items) return;
            plan.items.splice(itemIndex, 1);
            this.previewPlanAiPlans(plans.filter((item) => item.items?.length), { rxRevision: this._planAiPreviewRxRevision });
        },

        collectPlanAiPreviewPlans(replaceItem, replacement) {
            const plans = [];
            document.querySelectorAll('.plan-ai-preview-plan').forEach((planEl) => {
                const date = String(planEl.querySelector('[data-preview-date]')?.value || '').trim();
                const notes = String(planEl.querySelector('[data-preview-notes]')?.value || '').trim();
                const draftOrigin = String(planEl.getAttribute?.('data-draft-origin') || '').trim();
                const items = [];
                planEl.querySelectorAll('.plan-ai-preview-item').forEach((itemEl) => {
                    if (itemEl === replaceItem && replacement) {
                        const { name, category, spec, partialSpec, source, sourceActionId, prescriptionActionId, actionKey, canonicalName, progressionGroup, progressionLevel, chainId } = replacement;
                        items.push({
                            name, category, spec, partialSpec, sourceActionId, prescriptionActionId, actionKey,
                            canonicalName, progressionGroup, progressionLevel, chainId, userOverride: true, excludeFromPr: true,
                            aiReasoning: itemEl.querySelector('[data-preview-reason]')?.value?.trim() || '',
                            invalidSpec: Boolean(replacement.missingDose), policy: { source }
                        });
                        return;
                    }
                    const name = String(itemEl.querySelector('[data-preview-name]')?.value || '').trim();
                    if (!name) return;
                    const readRaw = (sel) => {
                        const raw = itemEl.querySelector(sel)?.value;
                        return raw == null ? '' : String(raw).trim();
                    };
                    const setsRaw = readRaw('[data-preview-sets]');
                    const repsRaw = readRaw('[data-preview-reps]');
                    const workRaw = readRaw('[data-preview-work]');
                    const repRestRaw = readRaw('[data-preview-rep-rest]');
                    const actionRestRaw = readRaw('[data-preview-rest]');
                    const weightRaw = readRaw('[data-preview-weight]');
                    const weightUnitRaw = readRaw('[data-preview-weight-unit]');
                    const targetRpeRaw = readRaw('[data-preview-target-rpe]');

                    const sets = setsRaw === '' ? 0 : readNumber(setsRaw, 0);
                    const reps = repsRaw === '' ? 0 : readNumber(repsRaw, 0);
                    const work = workRaw === '' ? 0 : readNumber(workRaw, 0);
                    const isAlt = !!itemEl.querySelector('[data-preview-is-alt]')?.checked;
                    const rawMode = String(itemEl.querySelector('[data-preview-mode]')?.value || '').trim();
                    const mode = VALID_MODES.includes(rawMode) ? rawMode : (isAlt ? 'alt-reps' : 'reps');
                    const isHoldMode = mode === 'hold' || mode === 'alt-hold';
                    const wasMissing = itemEl.getAttribute('data-missing-dose') === 'true';
                    const mustKeep = itemEl.getAttribute('data-must-keep') === 'true';
                    const riskConfirm = itemEl.getAttribute('data-risk-confirm') === 'true';

                    let invalidInputReason = '';
                    if (weightRaw !== '' && (!Number.isFinite(Number(weightRaw)) || Number(weightRaw) < 0)) {
                        invalidInputReason = `${name}：目标负荷不能为负数`;
                    } else if (targetRpeRaw !== '' && (!Number.isFinite(Number(targetRpeRaw)) || Number(targetRpeRaw) < 1 || Number(targetRpeRaw) > 10)) {
                        invalidInputReason = `${name}：目标 RPE 需在 1 到 10 之间`;
                    } else if ([sets, reps, work].some((v) => !Number.isFinite(v) || v < 0)) {
                        invalidInputReason = `${name}：组数/次数/时长不能为负数`;
                    }
                    const missingDose = sets < 1 || (isHoldMode ? work <= 0 : (reps <= 0 && (wasMissing || work <= 0)));
                    if (!invalidInputReason && !missingDose && !isHoldMode && reps <= 0 && work > 0) {
                        invalidInputReason = `${name}：计次模式请填写每组次数，或切换为计时模式`;
                    }

                    const afMap = [['data-preview-sets', 'sets'], ['data-preview-reps', 'reps'], ['data-preview-work', 'work'], ['data-preview-rep-rest', 'repRest'], ['data-preview-rest', 'actionRest']];
                    const autoFilled = Array.from(itemEl.querySelectorAll('[data-auto-filled]')).map((el) => {
                        const input = el.querySelector('input');
                        return afMap.find(([attr]) => input?.hasAttribute(attr))?.[1] || '';
                    }).filter(Boolean);
                    const category = normalizeAiCategory(itemEl.querySelector('[data-preview-category]')?.value || 'main');
                    const repRestVal = repRestRaw === '' ? 0 : clampInt(readNumber(repRestRaw, 0));
                    const actionRestVal = actionRestRaw === '' ? 45 : clampInt(readNumber(actionRestRaw, 45));
                    const groupRestAttr = itemEl.getAttribute('data-preview-group-rest');
                    const baseRest = {
                        repRest: repRestVal,
                        actionRest: actionRestVal,
                        ...(hasSpecNum(groupRestAttr) ? { groupRest: clampInt(groupRestAttr) } : {}),
                        isAlt: isAlt || mode.startsWith('alt-'),
                        mode
                    };
                    const baseExtras = {
                        ...(weightRaw !== '' && Number(weightRaw) > 0 ? { weight: Number(weightRaw), weightUnit: /^(?:kg|lb|band)$/.test(weightUnitRaw) ? weightUnitRaw : 'kg' } : {}),
                        ...(targetRpeRaw !== '' ? { targetRpe: Number(targetRpeRaw) } : {})
                    };
                    const partialSpec = missingDose ? {
                        ...(sets >= 1 ? { sets: Math.round(sets) } : {}),
                        ...(reps > 0 ? { reps: Math.round(reps) } : {}),
                        ...(work > 0 ? { work: Math.round(work) } : {}),
                        ...baseRest,
                        ...baseExtras
                    } : null;
                    const coerced = missingDose ? { spec: null, autoFilled: [] } : coerceAiSpec({
                        name,
                        category,
                        spec: {
                            sets: Math.max(1, Math.round(sets)),
                            reps: Math.round(reps),
                            work: Math.round(work),
                            ...baseRest,
                            ...baseExtras
                        }
                    }, { preserveUserValues: true });
                    const reason = String(itemEl.querySelector('[data-preview-reason]')?.value || '').trim();
                    const originalSpec = itemEl.getAttribute('data-original-spec') || '';
                    const originalName = itemEl.getAttribute('data-original-name') || '';
                    const originalCategory = itemEl.getAttribute('data-original-category') || '';
                    const originalReason = itemEl.getAttribute('data-original-reason') || '';
                    const specChanged = !missingDose && originalSpec && planActionSpecFingerprint(coerced.spec) !== originalSpec;
                    const textChanged = name !== originalName || category !== originalCategory || reason !== originalReason;
                    const choiceId = name === originalName
                        ? itemEl.getAttribute('data-preview-prescription-action-id') || itemEl.getAttribute('data-preview-source-action-id')
                        : '';
                    const choice = resolvePlanActionChoiceForText(this, name, choiceId);
                    const userOverride = itemEl.getAttribute('data-original-user-override') === 'true' || Boolean(choice) || textChanged || specChanged;
                    const inferredMeta = planActionChoiceMeta({
                        name,
                        rawDescription: reason,
                        actionKey: userOverride && !choice ? '' : itemEl.getAttribute('data-preview-action-key') || '',
                        canonicalName: userOverride && !choice ? '' : itemEl.getAttribute('data-preview-canonical-name') || '',
                        progressionGroup: userOverride && !choice ? '' : itemEl.getAttribute('data-preview-progression-group') || '',
                        progressionLevel: userOverride && !choice ? 0 : readNumber(itemEl.getAttribute('data-preview-progression-level') || 0, 0),
                        chainId: userOverride && !choice ? '' : itemEl.getAttribute('data-preview-chain-id') || ''
                    });
                    const selectedMeta = choice || inferredMeta;
                    const sourceLabel = choice?.sourceLabel || '';
                    const choiceSource = choice?.source || itemEl.getAttribute('data-choice-source') || '';
                    const doseRevision = itemEl.getAttribute('data-rx-dose-revision') || '';
                    const confirmInput = itemEl.querySelector('[data-preview-user-confirm]');
                    const requiresRisk = Boolean(confirmInput || riskConfirm);
                    const requiresUserConfirm = Boolean(requiresRisk || missingDose);
                    items.push({
                        name,
                        category,
                        spec: coerced.spec,
                        ...(partialSpec ? { partialSpec } : {}),
                        ...(doseRevision && partialSpec && !invalidInputReason
                            ? { _previewRxInput: { revision: doseRevision, spec: partialSpec } } : {}),
                        ...(doseRevision && coerced.spec && !invalidInputReason
                            ? { confirmedPrescriptionDose: { revision: doseRevision, spec: coerced.spec } } : {}),
                        invalidSpec: missingDose,
                        ...(invalidInputReason ? { invalidInputReason } : {}),
                        cooldownRefs: [],
                        aiReasoning: reason,
                        durationEstHint: '',
                        requiresUserConfirm,
                        userConfirmed: confirmInput ? confirmInput.checked === true : false,
                        status: 'todo',
                        doneSets: 0,
                        userOverride,
                        excludeFromPr: true,
                        actionKey: selectedMeta.actionKey || '',
                        canonicalName: selectedMeta.canonicalName || name,
                        progressionGroup: selectedMeta.progressionGroup || '',
                        progressionLevel: Number(selectedMeta.progressionLevel || 0),
                        chainId: selectedMeta.chainId || '',
                        sourceActionId: choice?.sourceActionId || (!userOverride ? itemEl.getAttribute('data-preview-source-action-id') : '') || '',
                        prescriptionActionId: choice?.prescriptionActionId || (!userOverride ? itemEl.getAttribute('data-preview-prescription-action-id') : '') || '',
                        ...((choice || userOverride || missingDose || choiceSource) ? {
                            policy: {
                                source: choiceSource || 'user-preview',
                                choiceLabel: sourceLabel,
                                prescriptionName: choice?.source === 'prescription' ? choice.name : '',
                                missingDose,
                                mustKeep,
                                riskConfirmRequired: requiresRisk
                            }
                        } : {}),
                        ...((autoFilled.length || coerced.autoFilled?.length) ? { autoFilled: [...new Set([...autoFilled, ...(coerced.autoFilled || [])])] } : {})
                    });
                });
                const typeText = String(planEl.querySelector('.plan-ai-preview-type')?.textContent || '').trim();
                const type = ['减脂日程', '减脂计划'].includes(typeText)
                    ? 'cut'
                    : ['增肌日程', '增肌计划'].includes(typeText)
                        ? 'bulk'
                        : typeText === '综合训练'
                            ? 'maintenance'
                            : typeText === '自定义计划'
                                ? 'custom'
                                : 'rehab';
                if (date && items.length) plans.push({ date, type, title: typeText || this.planTypeMeta?.(type)?.label || '训练计划', notes, source: draftOrigin === 'template' ? 'manual' : 'ai', ...(draftOrigin ? { draftOrigin } : {}), items });
            });
            return plans;
        },

        confirmPlanAiPlans(options = {}) {
            const pending = preparedPlanSaves.get(this);
            if (pending) return persistPreparedPlan(this, pending);
            if (!this.checkAiPrescriptionRevision) return window.dataPlanAi.commitPlanAiPreview.call(this, options);
            return this.confirmFreshPlanAiPreview(options);
        },

        async confirmFreshPlanAiPreview(options) {
            const button = queryPlanAiPreview('[data-plan-ai-confirm-save]');
            if (!button || this._planAiConfirmActive) return;
            this._planAiConfirmActive = true;
            const draft = this._pendingPlanAiPlans;
            const editSnapshot = () => JSON.stringify([...button.closest('.md-modal').querySelectorAll('input, select, textarea')].map((control) => [
                control.value, control.type === 'checkbox' && control.checked
            ]));
            try {
                const before = editSnapshot();
                const issue = await this.checkAiPrescriptionRevision(this._planAiPreviewRxRevision);
                if (button !== queryPlanAiPreview('[data-plan-ai-confirm-save]') || draft !== this._pendingPlanAiPlans) return;
                if (issue || before !== editSnapshot()) {
                    this.setPlanAiPreviewIssue?.(issue || '核对时计划有改动，请检查后重新确认。');
                    return;
                }
                return await this.commitPlanAiPreview(options);
            } finally {
                this._planAiConfirmActive = false;
            }
        },

        commitPlanAiPreview(options = {}) {
            const pending = preparedPlanSaves.get(this);
            if (pending) return persistPreparedPlan(this, pending);
            const durable = typeof this.flush === 'function';
            if (durable && !planWritable(this)) {
                this.setPlanAiPreviewIssue?.('本机草稿待核对，请刷新后重试，未创建计划。');
                return;
            }
            const forceUserPlanOverwrite = options === true || options?.forceUserPlanOverwrite === true;
            const allowUserPlanMerge = !forceUserPlanOverwrite && (this._planAiAllowUserPlanMerge || hasUserPlanMergeIntent(this._lastPlanAiPrompt || ''));
            const confirmBtn = queryPlanAiPreview('[data-plan-ai-confirm-save]');
            if (confirmBtn && !forceUserPlanOverwrite) {
                confirmBtn.dataset.force = '';
                confirmBtn.textContent = '保存计划';
            }
            let plans = this.collectPlanAiPreviewPlans?.() || [];
            if (!plans.length) {
                this.setPlanAiPreviewIssue?.('预览里没有可保存的训练动作');
                window.toast?.show?.('预览里没有可保存的训练动作', 'error');
                return;
            }
            const customScope = ownedPreview(this, confirmBtn?.closest?.('.md-modal'))?.customDates || this._planAiCustomDates;
            if (customScope) {
                const dates = validCustomPlanDates(this, customScope);
                const expected = new Set(dates.flatMap(date => normalizePlanTypes(this._planAiTypes).map(type => date + '/' + type)));
                const found = plans.map(plan => plan.date + '/' + (plan.type || 'rehab'));
                if (!expected.size || found.length !== expected.size || new Set(found).size !== found.length || found.some(key => !expected.has(key))) {
                    this.setPlanAiPreviewIssue?.('自定义范围必须保持选定日期和目标完整。请返回工作台重新选择范围并生成。');
                    return;
                }
            }
            const preInvalid = plans.flatMap((p) => p.items || []).find((it) => it.invalidInputReason);
            if (preInvalid) {
                this.setPlanAiPreviewIssue?.(preInvalid.invalidInputReason);
                this.focusPlanAiPreviewItem?.(preInvalid);
                window.toast?.show?.(preInvalid.invalidInputReason, 'error', 5200);
                return;
            }
            if (window.planPolicy?.sanitizeGeneratedPlans) {
                plans = window.planPolicy.sanitizeGeneratedPlans(plans, {
                    db: this.db || {},
                    activeRecords: this.activeRecords?.bind(this),
                    sourcePlans: this.activeRecords?.(this.db?.dailyPlans || []) || [],
                    types: normalizePlanTypes(this._planAiTypes || plans.map((plan) => plan.type || 'rehab')),
                    ensureTaskShape: (item) => item,
                    keepBlockedAsConfirm: true,
                    respectUserOverride: true
                });
            }
            const hardBlocked = plans.flatMap((plan) => plan.items || []).find((item) => item.policy?.blocked);
            if (hardBlocked) {
                const message = `「${hardBlocked.name || '未命名动作'}」与当前处方冲突，本批计划未保存。请从本次计划删除，不可通过勾选恢复。`;
                this.setPlanAiPreviewIssue?.(message);
                this.focusPlanAiPreviewItem?.(hardBlocked);
                window.toast?.show?.(message, 'error', 5200);
                return;
            }
            const missingDoseItems = plans.flatMap((plan) => plan.items || []).filter((item) => item.invalidSpec || item.policy?.missingDose || !item.spec);
            if (missingDoseItems.length) {
                const firstMissing = missingDoseItems[0] || {};
                const message = `还有 ${missingDoseItems.length} 个动作待补充剂量（${firstMissing.name || '未命名动作'}），请补齐组数/次数或秒数，可选动作可删除。`;
                this.previewPlanAiPlans(plans, { skipSanitize: true, issue: { message, item: firstMissing } });
                window.toast?.show?.(message, 'error', 5200);
                return;
            }
            const unconfirmed = plans.flatMap((plan) => plan.items || []).filter((item) => item.requiresUserConfirm && !item.userConfirmed);
            if (unconfirmed.length) {
                const firstUnconfirmed = unconfirmed[0] || {};
                const message = `还有 ${unconfirmed.length} 个风险确认未勾选，已定位到第一个：${firstUnconfirmed.name || '未命名动作'}`;
                this.previewPlanAiPlans(plans, { skipSanitize: true, issue: { message, item: firstUnconfirmed } });
                window.toast?.show?.(message, 'error', 5200);
                return;
            }
            const isTemplateOrigin = this._pendingPlanAiDraftOrigin === 'template' || plans.every((p) => p.draftOrigin === 'template' || p.source === 'manual');
            const hasAutoFilled = plans.some((plan) => plan.items.some((item) => item.autoFilled?.length));
            const batchBeforePlans = [];
            const batchAfterPlans = [];
            const prepared = [];
            const wantedByDate = new Map();
            for (const plan of plans) {
                if (!wantedByDate.has(plan.date)) wantedByDate.set(plan.date, new Set());
                const types = wantedByDate.get(plan.date);
                const type = plan.type || 'rehab';
                if (types.has(type)) {
                    this.setPlanAiPreviewIssue?.('同一日期与类型存在重复计划，本批计划未保存。');
                    return;
                }
                types.add(type);
            }
            // Read once. getDailyPlans() normalizes/replaces db.dailyPlans; holding
            // objects from before that call can make an apparent delete a no-op.
            const before = this.activeRecords(this.db.dailyPlans || []).filter((plan) => wantedByDate.has(plan.date) && !plan.deleted);
            const deletions = before.filter((plan) =>
                plan.id && !wantedByDate.get(plan.date)?.has(plan.type || 'rehab')
                && !window.planPolicy?.isUserOwnedPlan?.(plan)
                && !(plan.items || []).some((item) => item && !item.deleted));
            const deletedIds = new Set(deletions.map(({ id }) => id));
            let blockedReason = '';
            let blockedViolation = null;
            plans.forEach((plan) => {
                if (blockedReason) return;
                const current = before.find((item) => item.date === plan.date && (item.type || 'rehab') === (plan.type || 'rehab'));
                const currentUserPlan = window.planPolicy?.isUserOwnedPlan?.(current);
                const forceCurrentUserPlan = forceUserPlanOverwrite && currentUserPlan;
                const preserved = (current?.items || []).filter((item) => item && !item.deleted &&
                    (item.prescriptionActionId || item.policy?.source === 'prescription' || item.policy?.mustKeep || item.locked ||
                    (forceCurrentUserPlan ? (item.status === 'done' || item.status === 'in-progress' ||
                        Number(item.doneSets || 0) > 0 || item.feedback?.doneAt) : protectedPlanTask(item, current))));
                const aiItems = plan.items.map((item) => {
                    const meta = window.planPolicy?.actionMetaForName?.(item.name || '') || {};
                    const chain = this.activeRecords(this.db.progressionChains || []).find((entry) => entry.id === item.chainId || entry.group === item.chainId)
                        || window.planChains?.find?.(item.chainId || meta.chainId || '');
                    return this.ensureTaskShape({
                        ...item,
                        actionKey: item.actionKey || meta.actionKey || '',
                        canonicalName: item.canonicalName || meta.canonicalName || item.name || '',
                        progressionGroup: item.progressionGroup || meta.progressionGroup || '',
                        progressionLevel: Number(item.progressionLevel ?? meta.progressionLevel ?? 0),
                        chainId: chain?.id || item.chainId || meta.chainId || ''
                    });
                }).filter((item) => !preserved.some((protectedItem) => window.planPolicy?.tasksShareIdentity?.(item, protectedItem)));
                const merged = this.ensureDailyPlanShape({
                    ...(current || {}),
                    date: plan.date,
                    type: plan.type || 'rehab',
                    title: plan.title || this.planTypeMeta?.(plan.type)?.label || '训练计划',
                    source: isTemplateOrigin ? 'manual' : (currentUserPlan && allowUserPlanMerge ? (current.source || 'manual') : 'ai'),
                    notes: plan.notes,
                    searchEvidence: isTemplateOrigin ? [] : (this._lastPlanAiMeta?.searchEvidence || []),
                    items: [...preserved, ...aiItems]
                });
                const validation = currentUserPlan && (forceUserPlanOverwrite || allowUserPlanMerge || !(current.items || []).some((item) => item && !item.deleted)) ? null : window.planPolicy?.validatePlanChanges?.({
                    beforePlans: current ? [current] : [],
                    afterPlans: [merged],
                    source: isTemplateOrigin ? 'manual' : 'ai'
                });
                if (validation && !validation.ok) {
                    blockedViolation = validation.violations[0] || null;
                    blockedReason = blockedViolation?.reason || '存在受保护任务变更';
                    return;
                }
                if (current) batchBeforePlans.push(clone(current));
                prepared.push({ current, merged, sourcePlan: plan, candidateIds: aiItems.map((item) => item.id).filter(Boolean) });
            });
            if (blockedReason) {
                const canForce = blockedReason === '手工/导入计划不能被自动改写';
                const message = `训练计划未保存：${blockedReason}${canForce ? '。确认替换请点强制入库。' : ''}`;
                this.setPlanAiPreviewIssue?.(message);
                this.focusPlanAiPreviewItem?.({ name: blockedViolation?.taskName || blockedViolation?.duplicateName || '' });
                if (canForce && confirmBtn) {
                    confirmBtn.dataset.force = 'true';
                    confirmBtn.textContent = '强制入库';
                }
                window.toast?.show?.(message, 'error', 6200);
                return;
            }
            // Explicit, local preflight only; legacy callers never consult scheduling settings.
            let scheduleCheck;
            if (typeof options?.checkLocalSchedule === 'function') {
                const dates = [...wantedByDate.keys()];
                const replacedIds = new Set(prepared.map(({ current }) => current?.id).filter(Boolean));
                const retained = before.filter((plan) => !replacedIds.has(plan.id) && !deletedIds.has(plan.id));
                scheduleCheck = options.checkLocalSchedule({
                    dates,
                    planned: clone([...retained, ...prepared.map(({ merged }) => merged)]),
                    before: clone(before),
                    candidateIds: prepared.flatMap((entry) => entry.candidateIds),
                });
                if (scheduleCheck?.ok !== true) {
                    this.setPlanAiPreviewIssue?.(scheduleCheck?.message || '无法核对可用时间，本批计划未保存。');
                    return;
                }
            }
            const changes = [];
            prepared.forEach(({ current, merged, sourcePlan }) => {
                changes.push(...(window.planPolicy?.buildPlanAdjustmentChanges?.(current || {}, merged, sourcePlan) || []));
                const saved = this.saveDailyPlan?.(merged, { save: false }) || merged;
                batchAfterPlans.push(clone(saved));
            });
            deletions.forEach((old) => {
                const live = this.db.dailyPlans.find((plan) => plan.id === old.id && !plan.deleted);
                if (!live) return;
                batchBeforePlans.push(clone(old));
                live.deleted = true;
                this.touchRecord?.(live, ['deleted']);
                batchAfterPlans.push(clone(live));
                if (this.selectedPlanId === old.id) this.selectedPlanId = '';
            });
            if (!this.selectedPlanId && plans[0]) {
                const selected = this.db.dailyPlans.find((item) => !item.deleted && item.date === plans[0].date &&
                    (item.type || 'rehab') === (plans[0].type || 'rehab'));
                this.selectedPlanId = selected?.id || '';
            }
            this.createPlanAdjustmentBatch?.({
                source: isTemplateOrigin ? 'manual' : 'ai',
                status: 'applied',
                createdAt: Date.now(),
                appliedAt: Date.now(),
                sourceDate: this.logicalDateKey?.() || this.dateKey?.(new Date()) || '',
                targetDates: [...new Set(plans.map((plan) => plan.date).filter(Boolean))],
                trigger: { type: isTemplateOrigin ? 'template-draft' : 'ai-regenerate' },
                summary: isTemplateOrigin ? '模板/预选动作草稿落库' : 'AI 生成/重排训练计划',
                beforePlans: batchBeforePlans,
                afterPlans: batchAfterPlans,
                changes,
                undo: { beforePlansRef: 'inline', canUndo: true }
            }, { save: false });
            const localSummary = options?.localScheduleSummary?.(scheduleCheck);
            const finish = (owned = true) => {
                if (owned) {
                    this._planAiDraft = null;
                    this._pendingPlanAiDraftOrigin = '';
                    closeSavedPlanPreview(this, confirmBtn);
                }
                this.render?.();
                if (localSummary) {
                    window.toast?.show?.(localSummary, 'success');
                } else if (hasAutoFilled) {
                    window.toast?.show?.('训练计划已落库（部分字段由默认值补全，可进入「调整任务参数」修正）', 'info', 5000);
                } else {
                    window.toast?.show?.('训练计划已生成', 'success');
                }
            };
            if (!durable) { this.save(); finish(); return; }
            const draft = this._pendingPlanAiPlans;
            return window.planPreparedSave.submit(this, {
                button: confirmBtn, finish,
                owns: () => this._pendingPlanAiPlans === draft && confirmBtn === queryPlanAiPreview('[data-plan-ai-confirm-save]'),
                issue: message => this.setPlanAiPreviewIssue?.(message),
                controls: '.plan-ai-preview-plan :is(input, select, textarea, button)'
            });
        }
    };
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        const remountIfOpen = () => {
            const sheet = document.getElementById?.('planAiSheet');
            if (sheet && !sheet.classList.contains('hidden')) window.data?.mountPlanAiPickerReady?.();
        };
        window.addEventListener('ai:catalog-changed', remountIfOpen);
        window.addEventListener('ai:task-routes-changed', remountIfOpen);
    }
})();
