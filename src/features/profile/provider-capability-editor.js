import { loadReferenceCatalog, findModelReference, listModelReferences } from '../../../ai-reference-catalog-pure.mjs';

const styles = {
    openai: { effort: 'reasoning_effort', 'enable-thinking': 'enable_thinking', 'thinking-type': 'thinking.type',
        'openrouter-reasoning': 'reasoning (OpenRouter)' },
    'openai-responses': { 'openai-responses': 'reasoning.effort' },
    claude: { 'claude-budget': 'thinking.budget_tokens' },
    gemini: { 'gemini-level': 'thinkingLevel', 'gemini-budget': 'thinkingBudget' }
};
const state = v => v === true ? '支持' : v === false ? '不支持' : '未声明';
const node = (tag, value, cls) => {
    const el = document.createElement(tag);
    if (value) el.textContent = value;
    if (cls) el.className = cls;
    return el;
};
const button = (label, fn) => {
    const b = node('button', label, 'md-btn md-btn-tonal'); b.type = 'button'; b.addEventListener('click', fn); return b;
};
const field = (label, input) => {
    const l = node('label', '', 'ai-capability-field'); l.append(node('span', label), input); return l;
};
const select = choices => {
    const s = node('select');
    Object.entries(choices).forEach(([id, text]) => { const o = node('option', text); o.value = id; s.append(o); });
    return s;
};
const list = v => Array.isArray(v) && v.length ? v.join('、') : '未收录';

export async function enrichModels(models, profile, strict = false) {
    let catalog;
    try { catalog = await loadReferenceCatalog(); }
    catch (e) { if (strict) throw new Error('模型目录不可用，未修改配置。', { cause: e }); return models; }
    return models.map(model => ({ ...model, referenceModel: findModelReference(catalog, model.id, {
        canonicalId: model.referenceChoice
    }) || undefined }));
}

export async function enrichProvider(ai, profile, sameEndpoint) {
    profile = { ...profile };
    const originals = ai.models.filter(m => m.profileId === profile.id), base = ai._catalogBase, key = ai.apiKeyFor?.(profile.id);
    const snapshot = ai.modelCandidates?.[profile.id];
    const [models, candidates] = await Promise.all([
        enrichModels(originals, profile, true), enrichModels(snapshot?.models || [], profile, true)
    ]);
    if (!sameEndpoint(profile, ai.findProfile(profile.id)) || key !== ai.apiKeyFor?.(profile.id) || base !== ai._catalogBase) throw new Error('连接或目录已变更，请重新读取。');
    const refs = new Map(models.map(m => [m.id, m]));
    const next = ai.models.map(m => {
        const ref = m.profileId === profile.id && refs.get(m.id);
        return ref && ref.referenceChoice === m.referenceChoice ? { ...m, referenceModel: ref.referenceModel } : m;
    });
    const aux = snapshot && ai.modelCandidates[profile.id] === snapshot ? { candidates: { ...ai.modelCandidates, [profile.id]: { ...snapshot, models: candidates } } } : {};
    await ai.commitModelCatalog(next, { strict: true, aux });
    return models.filter(m => m.referenceModel).length;
}

const resultText = check => {
    if (!check) return '未测试';
    if (check.status === 'verified') return '已实测通过';
    if (check.status === 'mismatch') return '网关回显与请求档位不一致';
    if (check.acknowledged === true) return '网关回显档位一致，不代表实际推理深度';
    if (check.accepted === true) return '请求已接受，不能确认档位生效';
    if (check.code === 'PROBE_BUDGET_LIMIT') return '测试预算过高，未发送';
    if (check.httpStatus === 429) return '网关返回 429，未确认';
    if (check.status === 'rejected') return '请求被拒绝';
    if (['mismatch', 'failed', 'not-verified'].includes(check.status)) return '测试未通过';
    if (check.status === 'unsupported' || check.status === 'unavailable' || check.status === 'blocked') return '当前路由无法进行测试';
    return '未确认';
};

export function openCapabilityEditor({ root, profile, id, row, opener, sameEndpoint, onSave }) {
    if (row.nextElementSibling?.dataset.capabilityEditor === id) {
        row.nextElementSibling.remove(); opener.setAttribute('aria-expanded', 'false'); return;
    }
    const ai = root.ai;
    profile = { ...profile };
    const openingKey = ai.apiKeyFor(profile.id);
    let openingBase = ai._catalogBase;
    const scopedIdentity = () => ({ provider: profile.provider,
        endpointFingerprint: root.aiModelCatalogPure?.endpointFingerprint?.(profile.baseUrl) });
    const current = () => sameEndpoint(profile, ai.findProfile(profile.id)) && openingKey === ai.apiKeyFor(profile.id) && openingBase === ai._catalogBase
        ? ai.models.find(m => m.profileId === profile.id && m.id === id) : null;
    const model = current();
    if (!model) return;
    row.closest('.ai-provider-models')?.querySelectorAll('[data-capability-editor]').forEach(el => {
        el.previousElementSibling?.querySelector('[aria-expanded="true"]')?.setAttribute('aria-expanded', 'false');
        el.remove();
    });
    const section = node('section', '', 'ai-capability-editor');
    section.dataset.capabilityEditor = id;
    section.setAttribute('aria-label', '配置 ' + id);
    opener.setAttribute('aria-expanded', 'true');
    const summary = node('div');
    let selectedReference = model.referenceModel;
    const renderSummary = (item, reference = item.referenceModel) => {
        const caps = item.capabilities || {};
        const checks = item.connectionChecks || {};
        selectedReference = reference;
        const control = reference?.reasoning;
        summary.replaceChildren(node('p', reference ? [
            '目录：' + reference.canonicalId, '输入：' + list(reference.inputModalities),
            '输出：' + list(reference.outputModalities), '思考：' + (control?.levels?.length ? list(control.levels)
                : { toggle: '可开关', budget_tokens: '令牌预算', budget: '令牌预算', fixed: '固定思考' }[control?.kind] || '档位未收录')
        ].join(' ｜ ') : '目录未匹配；可以关联标准模型。'));
        if (reference?.source?.url?.startsWith('https://')) {
            const a = node('a', reference.source.label || '目录来源'); a.href = reference.source.url;
            a.target = '_blank'; a.rel = 'noreferrer noopener'; summary.append(a);
        }
        const imageStatus = root.aiModelCatalogPure?.visionInputStatusForEndpoint?.(item, profile);
        summary.append(node('p', '网关声明：图片输入' + state(caps.vision) + '；思考' + state(caps.reasoning)),
            imageStatus?.status === 'observed' || imageStatus?.status === 'probe-failed' ? node('p', imageStatus.label) : node('span'),
            node('p', '本连接实测：读图 ' + resultText(checks.image)
                + (checks.imageVerifiedAt && checks.image?.status !== 'verified' ? '（此前曾通过）' : '') + '；思考 '
                + (checks.reasoning?.depth ? '(' + checks.reasoning.depth + ') ' : '') + resultText(checks.reasoning)));
    };
    renderSummary(model);
    const alias = node('input'); alias.value = model.referenceChoice || ''; alias.placeholder = '搜索或填写标准 ID';
    const options = node('datalist'); options.id = 'ai-capability-reference-ids';
    alias.setAttribute('list', options.id);
    alias.addEventListener('input', async () => {
        const query = alias.value;
        if (!query.trim()) { options.replaceChildren(); return; }
        try {
            const found = listModelReferences(await loadReferenceCatalog(), query, { limit: 10 });
            if (alias.value !== query) return;
            options.replaceChildren(...found.map(m => { const o = node('option'); o.value = m.canonicalId; return o; }));
        } catch { /* The connection remains usable without a catalog. */ }
    });
    const vision = select({ auto: '跟随连接', yes: '允许读图（手动）', no: '禁用读图（手动）' });
    vision.value = model.manualCapabilities?.vision === true ? 'yes' : model.manualCapabilities?.vision === false ? 'no' : 'auto';
    const reasoning = root.aiReasoningPure;
    const override = reasoning?.readModelReasoningOverride?.(null, profile.id, id);
    const style = select({ auto: '跟随连接', ...styles[profile.provider], none: '不发送思考设置' });
    style.value = override?.paramStyle || 'auto';
    const levels = node('input'); levels.placeholder = '例如 low, high=max';
    levels.value = reasoning?.formatConnectionReasoningInput?.(override) || '';
    const info = node('div'); info.setAttribute('role', 'status');
    const actions = node('div', '', 'ai-capability-actions');
    let pending = false;
    const busy = value => {
        pending = value;
        actions.querySelectorAll('button').forEach(b => { b.disabled = value; });
    };
    const guarded = fn => async () => {
        if (pending) return;
        if (!current()) { info.textContent = '连接已变更，请重新打开。'; return; }
        busy(true);
        try { await fn(); }
        catch (e) { info.textContent = e?.message || '操作未完成'; }
        finally { busy(false); }
    };
    const test = (kind, depth) => guarded(async () => {
        info.textContent = '测试中：只发送合成数据。';
        const { probeImageInput, probeReasoningEffort } = await import('../../../ai-capability-probe.mjs');
        if (!current()) { info.textContent = '连接已变更，请重新打开。'; return; }
        const settingsStamp = () => JSON.stringify([
            current()?.manualCapabilities || {},
            reasoning?.readModelReasoningOverride?.(null, profile.id, id)
        ]);
        const stamp = settingsStamp(), base = ai._catalogBase, key = ai.apiKeyFor?.(profile.id);
        const opts = { ai, profileId: profile.id, modelId: id };
        const result = kind === 'image' ? await probeImageInput(opts) : await probeReasoningEffort({ ...opts, depth });
        const latest = current();
        if (!latest || stamp !== settingsStamp() || base !== ai._catalogBase || key !== ai.apiKeyFor?.(profile.id)) { info.textContent = '连接或能力设置已变更，已丢弃本次结果。'; return; }
        const check = { status: result.status, parameterSent: result.parameterSent === true,
            accepted: result.accepted === true, acknowledged: result.acknowledged === true,
            code: result.code, httpStatus: Number(result.httpStatus) || null, at: new Date().toISOString(), ...(depth ? { depth } : {}) };
        const next = ai.models.map(m => m === latest ? { ...m, ...scopedIdentity(), connectionChecks: { ...m.connectionChecks, [kind]: check,
            ...(kind === 'image' && check.status === 'verified' ? { imageVerifiedAt: check.at } : {}) } } : m);
        await ai.commitModelCatalog(next, { strict: true });
        openingBase = ai._catalogBase;
        if (current()) renderSummary(current());
        info.textContent = resultText(check);
    });
    actions.append(button('核对目录', guarded(async () => {
        const [item] = await enrichModels([{ ...current(), referenceChoice: alias.value.trim() }], profile, true);
        if (current()) renderSummary(current(), item.referenceModel || null);
        info.textContent = item.referenceModel ? '已匹配；保存后记住关联。' : '没有确切匹配，未猜测模型。';
    })), button('使用目录档位草稿', guarded(async () => {
        const control = selectedReference?.reasoning;
        if (!control?.levels?.length) { info.textContent = '该目录条目没有离散档位，可手动配置。'; return; }
        if (style.value === 'auto' || style.value === 'none') { info.textContent = '先选这条连接实际使用的请求参数。'; style.focus(); return; }
        levels.value = control.levels.join(', ').toLowerCase();
        info.textContent = '已填入草稿；确认当前连接的档位和参数再保存。';
    })), button('测试读图', test('image')));
    const effective = () => {
        const config = ai.resolveTaskConfig('advice.chat', { primary: { profileId: profile.id, modelId: id } });
        return { ...config, reasoningReference: ai.getReasoningReference?.(profile.id, id, profile.provider, profile.baseUrl) || current()?.referenceModel };
    };
    const testSlot = node('span');
    const paintReasoningTests = () => {
        const configured = effective();
        const depths = reasoning?.resolveModelReasoningProfile?.({
            ...configured, customOverride: configured.customReasoningOverride
        })?.options?.filter(x => x.value !== 'auto') || [];
        testSlot.replaceChildren();
        if (depths.length && profile.provider !== 'acp') {
            const choice = select(Object.fromEntries(depths.map(x => [x.value, x.label])));
            choice.setAttribute('aria-label', '要测试的已保存档位');
            const run = button('测试已保存档位', () => test('reasoning', choice.value)());
            run.disabled = pending;
            testSlot.append(choice, run);
        }
    };
    actions.append(testSlot);
    paintReasoningTests();
    actions.append(button('保存能力设置', guarded(async () => {
        const requested = alias.value.trim(), base = ai._catalogBase, key = ai.apiKeyFor?.(profile.id);
        const [item] = await enrichModels([{ ...current(), referenceChoice: requested }], profile, Boolean(requested));
        if (requested && !item.referenceModel) throw new Error('没有找到这个标准模型 ID，未保存。');
        if (!reasoning || !current() || base !== ai._catalogBase || key !== ai.apiKeyFor?.(profile.id)) throw new Error('连接已变更或推理设置尚未就绪。');
        const parsed = reasoning.parseConnectionReasoningInput(levels.value, style.value);
        if (parsed.error) throw new Error(parsed.error);
        if (parsed.override) {
            const allowed = reasoning.resolveModelReasoningProfile({ ...effective(), reasoningReference: item.referenceModel,
                customOverride: parsed.override }).options.map(x => x.value);
            if (parsed.override.levels.some(x => !allowed.includes(x))) throw new Error('档位与当前协议不兼容，未保存。');
        }
        const latest = current();
        const manualVision = vision.value === 'auto' ? undefined : vision.value === 'yes';
        const checks = { ...latest.connectionChecks };
        if (JSON.stringify(parsed.override) !== JSON.stringify(override)) delete checks.reasoning;
        if (manualVision !== latest.manualCapabilities?.vision) { delete checks.image; delete checks.imageVerifiedAt; }
        const next = ai.models.map(m => m === latest ? { ...m, ...scopedIdentity(), referenceChoice: requested || undefined,
            referenceModel: item.referenceModel, manualCapabilities: { vision: manualVision }, connectionChecks: checks } : m);
        await ai.commitModelCatalog(next, { strict: true });
        reasoning.writeModelReasoningOverride(null, profile.id, id, parsed.override);
        root.aiTaskSettings?.render?.();
        onSave?.();
    })), button('关闭', () => { section.remove(); opener.setAttribute('aria-expanded', 'false'); opener.focus(); }));
    if (!styles[profile.provider]) { style.disabled = true; levels.disabled = true; }
    const iconVisual = root.aiModelVisual;
    if (iconVisual?.modelIconChoices) {
        const iconRow = { profileId: profile.id, modelId: id, ...scopedIdentity() };
        const iconPick = select(iconVisual.modelIconChoices);
        iconPick.value = iconVisual.readModelIconChoice(iconRow);
        const iconPreview = node('span', '', 'coModelMark');
        iconPreview.setAttribute('aria-hidden', 'true');
        const iconStatus = node('small'); iconStatus.setAttribute('role', 'status');
        const drawIcon = () => iconVisual.mountModelBadge(iconPreview, iconVisual.modelBadge({
            ...iconRow, canonicalId: current()?.referenceModel?.canonicalId || ''
        }, iconPick.value));
        const saveIcon = button('仅保存图标', () => {
            if (!current()) { iconStatus.textContent = '连接已改变，未保存图标。'; return; }
            if (!iconVisual.writeModelIconChoice(iconRow, iconPick.value)) {
                iconStatus.textContent = '无法保存图标。本机存储不可用。'; return;
            }
            iconStatus.textContent = '图标已保存到本机，模型能力和连接设置未改动。';
        });
        iconPick.addEventListener('change', drawIcon);
        drawIcon();
        section.append(field('模型图标（仅外观）', iconPick), iconPreview, saveIcon, iconStatus);
    }
    section.append(summary, field('关联标准模型（不改请求 ID）', alias), options,
        field('图片输入覆盖', vision), field('连接的思考参数', style),
        field('思考档位 / 映射（界面档位=请求值）', levels),
        node('small', '目录参考不会自动发送思考参数。测试会发送一次合成请求，可能计费。'), actions, info);
    row.after(section);
    alias.focus();
    if (!selectedReference && profile.provider !== 'acp') {
        const originalAlias = alias.value;
        void ai.loadReasoningReferences?.().then(ok => {
            if (!ok || !current() || !section.isConnected || alias.value !== originalAlias || selectedReference) return;
            const reference = effective().reasoningReference;
            if (reference) {
                renderSummary(current(), reference);
                paintReasoningTests();
            }
        }).catch(() => {});
    }
}
