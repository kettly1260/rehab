// Builds the frozen Coach inspector from the existing request preview and
// immutable per-answer evidence. No provider fetches or context assembly writes.
const modes = [['auto', '自动'], ['light', '轻量'], ['none', '仅提问']];
const dimensions = [['diet', '饮食'], ['training', '训练与康复'], ['weight', '体重'], ['goal', '目标']];
const names = [
    ['training', 'history', '训练记录', '条'], ['training', 'dailyPlans', '训练计划', '份'],
    ['training', 'futureDailyPlans', '未来安排', '份'], ['training', 'exerciseLogs', '手动运动', '条'],
    ['diet', 'foods', '饮食记录', '条'], ['weight', 'weights', '体重记录', '条'],
    ['training', 'rehabWeekly', '康复处方', '周'], ['goal', 'reports', '阶段报告', '份']
];

export function createTideEvidence(root, data) {
    const doc = root.ownerDocument;
    const host = doc.defaultView;
    /** @template {keyof HTMLElementTagNameMap} T @param {T} tag @param {string} [cls] @param {string} [text] */
    const make = (tag, cls = '', text = '') => {
        const el = doc.createElement(tag);
        if (cls) el.className = cls;
        if (text) el.textContent = text;
        return el;
    };
    const hint = text => make('small', 'coCtxNote', text);
    const append = (el, ...children) => { el.append(...children); return el; };
    const card = (title, ...children) => append(make('section', 'coCtxCard'), make('strong', '', title), ...children);
    const button = (label, click, value = '') => {
        const el = make('button', 'coHistoryChip', label);
        el.type = 'button';
        if (value) el.dataset.ctxValue = value;
        el.addEventListener('click', click);
        return el;
    };
    const options = (list, isOn, choose, cls, disabled = false) => append(make('div', 'coCtxChips ' + cls),
        ...list.map(([key, label]) => {
            const b = button(label, () => choose(key), key);
            b.setAttribute('aria-pressed', String(!disabled && isOn(key)));
            b.disabled = disabled;
            return b;
        }));

    function evidenceBody(ev) {
        const content = make('div', 'coCtxStack');
        const pills = make('div', 'coCtxChips');
        for (const [group, key, label, unit] of names) {
            const count = Number(ev?.counts?.[key] || 0);
            if (ev?.mode !== 'none' && ev?.contexts?.[group] !== false && count > 0) {
                const cover = ev?.coverage?.[key];
                const displayUnit = key === 'rehabWeekly' && cover ? '版本' : unit;
                const amount = cover ? `${cover.total} ${displayUnit}（明细 ${cover.detailed} · 摘要 ${cover.summarized}）` : `${count} ${unit}`;
                pills.append(make('span', 'coCtxBadge', `${label} ${amount}`));
            }
        }
        content.append(pills.childElementCount ? pills : hint('本次未自动附带个人健康记录。'));
        if (ev?.conversation?.related) content.append(hint(`同一会话相关旧对话引用 ${ev.conversation.related} 条（非健康记录）`));
        if (Array.isArray(ev?.truncations) && ev.mode !== 'none') {
            for (const entry of ev.truncations) content.append(hint('裁剪说明：' + entry));
        }
        return content;
    }
    let targetId = '';
    const unavailableAnswer = {};
    function select(id) { targetId = id || ''; }
    function currentAnswer() {
        const timeline = data?._adviceVirtualFallbackRecords || [];
        const recent = data?.db?.health?.aiAdviceChat || [];
        const valid = item => item?.role === 'assistant' && !item.deleted && !item.pending && !item.error && item.versionActive !== false;
        if (targetId) {
            // A live tombstone must win over a stale virtual-list snapshot.
            // Never show another answer's evidence for a specific message.
            const target = recent.find(item => item?.id === targetId) || timeline.find(item => item?.id === targetId);
            return valid(target) ? target : unavailableAnswer;
        }
        return timeline.findLast(valid) || recent.findLast(valid) || null;
    }
    function rangeText(ev) {
        const dates = ev?.startDate && ev?.endDate ? `（${ev.startDate} 至 ${ev.endDate}）` : '';
        return (ev?.rangeLabel || '分析范围') + dates;
    }
    function details(title, ...children) {
        const box = append(make('details', 'coCtxFold'), make('summary', '', title), ...children);
        box.open = true;
        return box;
    }
    function answer(m) {
        if (m === unavailableAnswer) return [hint('这条回答已不可用，无法查看它的数据依据。')];
        if (!m) return [hint('获得回答后，可检查这条回答实际使用的数据和外部来源。')];
        const recorded = value => typeof value === 'string' && value.trim() ? value.trim() : '未记录';
        const tokens = value => Number.isInteger(value) && value >= 0 ? String(value) : '未记录';
        // Older writers used 0 for a missing price; it is not proof of a free call.
        const cost = Number.isFinite(m.costUsd) && m.costUsd > 0 ? '$' + m.costUsd : '未记录';
        const depth = m.reasoningExecution;
        const depthLabel = value => value === 'provider-custom' ? '供应商自定义档位' : recorded(value);
        const reasoning = depth?.confirmedDepth ? `上游明确确认 ${depthLabel(depth.confirmedDepth)}`
            : depth?.parameterSent ? `已发送 ${depthLabel(depth.sentDepth)}；服务端执行未确认`
            : depth?.requestedDefault ? '供应商默认；未额外发送参数'
            : m.reasoningDepth ? `历史设置 ${recorded(m.reasoningDepth)}；未记录实际发送状态` : '未记录';
        const head = card(recorded(m.model) + ' · 回答详情与依据快照',
            hint('生成时间：' + recorded(m.at).replace('T', ' ')),
            hint(`供应商：${recorded(m.provider)} · 任务：${recorded(m.taskId)} · 思考：${reasoning}`),
            hint(`Token 输入：${tokens(m.tokenUsage?.in)} · 输出：${tokens(m.tokenUsage?.out)} · 估算费用：${cost}`));
        const ev = m.contextEvidence;
        const internal = ev?.counts
            ? details('数据依据：' + rangeText(ev) + ' · ' + (modes.find(([value]) => value === ev.mode)?.[1] || '原记录'), evidenceBody(ev))
            : hint('该条回答未保存内部数据依据。');
        const sources = host.searchEvidenceUi?.normalizeSources?.(m.searchEvidence) || [];
        const list = make('ul', 'coCtxSources');
        for (const source of sources) {
            const a = make('a', '', source.title || source.domain || '外部来源');
            a.href = source.url;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            list.append(append(make('li'), a, hint([source.domain, source.readStatus === 'deep-read' ? '已深读' : '仅摘要',
                source.official ? '官方来源' : ''].filter(Boolean).join(' · '))));
        }
        return [head, internal, list.childElementCount ? details('外部联网来源 · ' + list.childElementCount + ' 项', list)
            : hint('该条回答未引用外部联网资料。')];
    }
    function preview(repaint, manage) {
        const mode = data?.adviceContextMode || 'auto';
        const paused = mode === 'none';
        const form = /** @type {HTMLTextAreaElement|null} */ (root.querySelector('#advicePrompt'));
        const prompt = form?.value || '';
        let ev;
        if (!paused) {
            try { ev = data?.getAdviceContextEvidence?.({ prompt }); } catch { /* The estimate is optional. */ }
        }
        const set = (fn, key) => {
            data?.[fn]?.(key);
            repaint(key);
        };
        const body = [
            card('上下文模式', options(modes, key => key === mode, key => set('setAdviceContextMode', key), 'coCtxMode'),
                hint(paused ? '仅发送提问和你主动添加的内容，不会附带自动选取的个人记录。' : '按问题选择历史范围，轻量模式减少明细而不缩短覆盖范围；关闭维度不发送数据。')),
            card('允许发送的数据维度', options(dimensions, key => data?.adviceContexts?.[key] !== false,
                key => set('toggleAdviceContext', key), 'coCtxDimensions', paused)),
            card('本次分析依据预览（发送前预估）',
                hint(ev ? '预计数据范围：' + rangeText(ev) + (ev.targetDate ? ' · 指定日期：' + ev.targetDate : '') : (paused ? '仅提问模式' : '当前没有可预估的记录。')),
                evidenceBody(ev))
        ];
        if (data?.adviceRange === 'all') body.unshift(card('界面展示「全部聊天历史」≠ 发送全部健康记录',
            hint('此处只预估本次请求实际选用的数据范围。')));
        const active = data?.getActiveAdviceTemplate?.();
        const templates = data?.getAdviceTemplates?.() || [];
        body.push(card('选择提示词模板', ...(templates.length
            ? [options(templates.map(item => [item.id, item.name]), key => key === active?.id,
                key => set('selectAdviceTemplate', key), 'coCtxTemplates')]
            : [hint('未指定提示词模板。')]), ...(manage ? [append(make('div', 'coCtxLink'), button('在「我的」编辑模板与长期偏好 →', manage))] : [])));
        return body;
    }
    return { preview, answer, select, currentAnswer };
}
