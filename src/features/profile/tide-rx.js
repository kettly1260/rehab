import { buildPartialRxReview, rxHistoryForDate } from './tide-rx-review.js';

const labels = {
    new: '本周新增', continued: '继续执行', progressed: '进阶 / 调剂',
    dropped: '明确停做', watch: '观察中（不阻断）'
};
const isStop = item => ['stopped', 'dropped', 'paused'].includes(item.status) || item.contraindicated === true;
const live = array => Array.isArray(array) ? array.filter(item => item && !item.deleted && !item.deletedAt) : [];
const sourceText = week => week.sourceLabel || (week.source === 'ai-parsed-natural-language' ? '自然语言核对录入' : '待补充来源');
const version = week => week?.rxVersion || week?.prescriptionVersion || week?.weekStart || '无';

export function prescriptionPage(model, props, kit) {
    const { host, data, jump } = props;
    const { el, btn, wrap, note, row, kv, card, badge, fold, input, field, select } = kit;
    const api = data();
    const { rx, prescriptions } = model;
    const original = JSON.stringify(api.db.health?.rehabWeekly);
    const page = wrap('pfSectionGroup');
    page.dataset.tideRx = '';
    const tabs = wrap('pfSeg');
    const body = wrap('pfSectionGroup');
    const history = prescriptions.slice(1);
    let selection = 'current';
    let saving = false;
    let draft = null;
    const setDirty = value => { page.dataset.tideDirty = String(value); };
    const script = [
        ['current', '当前有效 (' + (model.rxVersion || (rx ? '本周' : '无')) + ')'],
        ['nl', '自然语言录入'], ['history', '历史与审计 (' + history.length + ')']
    ];
    for (const [key, label] of script) {
        const tab = btn(label, () => go(key), '', 'pfRxTab_' + key);
        tab.className = '';
        tabs.append(tab);
    }
    page.append(tabs, body);
    const prompt = wrap('pfCard warn', el('strong', '', '放弃草稿？已保存处方不会改变。'));
    prompt.setAttribute('role', 'region');
    prompt.setAttribute('aria-label', '未保存的更改');
    function confirmLeave(key) {
        const keep = btn('继续编辑', () => {
            prompt.remove();
            tabs.children[1].focus({ preventScroll: true });
        });
        const discard = btn('放弃更改', () => {
            setDirty(false);
            go(key);
            tabs.children[script.findIndex(([id]) => id === key)].focus({ preventScroll: true });
        }, 'danger');
        if (prompt.lastElementChild?.matches('.tideActions')) prompt.lastElementChild.remove();
        prompt.append(wrap('tideActions', keep, discard));
        tabs.after(prompt);
        keep.focus();
    }
    function go(key, edit = null) {
        if (saving || (key === selection && body.childElementCount && !edit)) return;
        if (page.dataset.tideDirty === 'true') return confirmLeave(key);
        prompt.remove();
        if (selection === 'nl') resetDraft();
        selection = key;
        Array.from(tabs.children).forEach((tab, i) => {
            tab.setAttribute('aria-pressed', String(script[i][0] === key));
            tab.textContent = script[i][1];
        });
        body.replaceChildren();
        if (key === 'nl') {
            resetDraft();
            if (edit) {
                // Review the real persisted object, not a lossy reparse of a
                // previous dose. No record changes until explicit confirmation.
                draft = host.structuredClone(edit);
                api._rehabWeeklyDraft = draft;
                showReview();
            } else inputPage();
        } else if (key === 'history') {
            const list = wrap('pfList');
            for (const week of history) list.append(row('history', week.weekStart,
                sourceText(week) + ' · ' + live(week.actions).length + ' 项', badge(version(week)),
                () => go('nl', week)));
            body.append(card('历史处方与核对', '按已保存周次排列；修改前核对原始记录。', [
                history.length ? list : note('暂无既往周处方。')
            ]));
        } else currentPage();
    }

    function resetDraft() {
        draft = null;
        api._rehabWeeklyDraft = api._rehabParseOwner = null;
        setDirty(false);
    }

    const dose = item => isStop(item) ? '停做' : item.spec ? api.rehabSpecLabel(item.spec, item.status) : '缺失剂量 · 待确认';
    function itemHead(item) {
        const text = isStop(item) ? labels.dropped : labels[item.status] || item.status || '待核对';
        const tone = isStop(item) ? 'danger' : item.status === 'watch' ? 'warn' : 'rehab';
        const name = item.name || item.displayName || '未命名动作';
        return wrap('pfDiffHead', wrap('pfRowTitleLine', el('strong', '', name + (item.bodyPart ? '（' + item.bodyPart + '）' : '')),
            badge(text, tone), item.tideInherited && badge('沿用原处方', 'rehab'),
            item.needsReview && badge('需核对确认', 'warn')), el('span', 'pfStatusText', dose(item)));
    }

    function currentPage() {
        const enter = btn('录入新处方 / 复诊更新', () => go('nl'), 'solid', 'pfRxGoNlBtn');
        const library = btn('查看处方动作库', () => jump('prescription-actions'));
        if (!rx) {
            body.append(card('当前尚未录入有效处方', '请切换至「自然语言录入」核对本周康复处方。', [wrap('tideActions', enter, library)]));
            return;
        }
        const items = live(rx.actions);
        const source = rx.sourceLabel || sourceText(rx);
        const mode = rx.updateMode === 'partial' ? '局部更新' : rx.updateMode === 'replace' ? '完整替换' : '按周录入';
        const details = kv([
            ['当前生效版本', version(rx) + '（最新确认处方优先于旧限与 AI 推断）'],
            ['处方来源', source], ['生效周期 / 复诊日', model.week + ' · 复诊 ' + (rx.followUpDate || rx.visitDate || '待定')],
            ['更新模式与动作数', mode + ' · 共 ' + items.length + ' 项']
        ]);
        const actions = wrap('tideActions', enter, btn('核对本周处方', () => go('nl', rx)), library);
        body.append(card('当前有效康复处方 · ' + version(rx), rx.summary || rx.therapistAssessment || rx.homework,
            [details, fold('查看原始处方文本（只读保存，不被 AI 改写）', [el('pre', 'pfMonoBox', rx.rawText || '未记录原文')]), actions],
            null, badge('当前生效', 'rehab')));
        const content = items.map(item => {
            const box = wrap('pfDiffItem' + (isStop(item) ? ' conflict' : ''), itemHead(item),
                el('small', 'secondary', [item.coachNote, item.changeNote, item.painRule,
                    isStop(item) && '明确停做，禁止自动恢复', item.status === 'watch' && '观察中，不自动加量'].filter(Boolean).join(' · ')));
            box.dataset.rxActionId = item.actionId || '';
            return box;
        });
        body.append(card('处方动作与安全边界明细', '观察中 ≠ 禁止训练；缺失剂量保持待确认。', content.length ? content : [note('暂无可显示的动作。')]));
    }

    function steps(index) {
        const names = [['1. 原文与更新方式', '基线：' + version(rx)],
            ['2. 差异审阅与核对', index > 0 ? '局部更新' : '等待解析'], ['3. 核对确认生效', '未确认前绝不改动原处方']];
        return wrap('pfSteps', ...names.map(([title, sub], i) => wrap('pfStep' +
            (index === i ? ' active' : i < index ? ' done' : ''), el('strong', '', title), el('small', '', sub))));
    }

    function inputPage() {
        const week = input('rehabWeekStart', api.rehabWeekStart?.() || api.logicalDateKey?.(), 'date', { required: true });
        const visit = input('rehabVisitDate', api.logicalDateKey?.(), 'date', { required: true });
        const raw = input('rehabPrescriptionText', '', 'textarea', { rows: 6, maxLength: 4000, placeholder: '粘贴或输入康复师原话、动作与剂量…' });
        const picker = wrap('');
        picker.dataset.aiTaskPicker = 'rehab.weekly';
        const message = el('p', 'note');
        message.id = 'rehabParseStatus';
        message.setAttribute('role', 'status');
        const parse = btn('解析为审阅草稿', async () => {
            if (!week.reportValidity() || !visit.reportValidity() || api._rehabParseOwner) return;
            setDirty(true);
            const tuple = JSON.stringify([week.value, visit.value, raw.value]);
            const history = rxHistoryForDate(api.db.health?.rehabWeekly, week.value);
            api._rehabWeeklyDraft = null;
            await api.parseRehabWeeklyWithAi({ inline: true, history });
            if (!raw.isConnected || !api._rehabWeeklyDraft) return;
            if (tuple !== JSON.stringify([week.value, visit.value, raw.value])) {
                api._rehabWeeklyDraft = null;
                message.textContent = '原文或日期已修改，请重新解析。';
                return;
            }
            if (original !== JSON.stringify(api.db.health?.rehabWeekly)) {
                api._rehabWeeklyDraft = null;
                message.textContent = '处方已变更，请返回重新打开并核对。';
                return;
            }
            draft = buildPartialRxReview(api._rehabWeeklyDraft, {
                history,
                rawText: raw.value,
                classify: host.rehabPolicy?.classifyPrescriptionAction
            });
            api._rehabWeeklyDraft = draft;
            draft.weekStart = week.value;
            draft.visitDate = visit.value;
            showReview();
        }, 'solid', 'rehabParseBtn');
        const examples = wrap('tideActions', ...[['short', '半结构化示例'], ['messy', '口语化示例'], ['pain', '带疼痛反馈']].map(([key, label]) =>
            btn(label, () => { api.fillRehabWeeklyExample(key); setDirty(true); })));
        const block = card('自然语言录入康复处方', '仅生成待核对草稿，确认前不会改写处方。', [
            note('局部更新 · 基线：' + version(rx) + '。未提及的动作、剂量、观察及停做限制保留。'),
            wrap('tideForm', wrap('pfGrid2', field('本周处方起始日期', week), field('复诊日期', visit)),
                field('康复师原话 / 运动描述', raw), fold('查看录入示例', [examples]), picker, message,
                wrap('tideActions', parse, btn('取消', () => go('current'))))
        ]);
        block.addEventListener('input', () => setDirty(true));
        body.append(steps(0), block);
        host.aiTaskSettings?.mountInlinePickers?.(body);
    }

    function showReview() {
        setDirty(true);
        tabs.children[1].textContent = '差异审阅草稿 (待确认)';
        const list = draft.actions || [];
        const conditions = live(api.db.health?.profile?.conditions);
        const details = list.map((item, index) => {
            const block = wrap('pfDiffItem' + (isStop(item) ? ' conflict' : ''), itemHead(item),
                note(item.rawDescription || item.coachNote || '请核对动作与剂量信息。'));
            block.dataset.rehabActionIndex = String(index);
            const protectedAction = item.tideInherited || isStop(item) || host.rehabPolicy?.classifyPrescriptionAction?.(item)?.executionPolicy === 'hard_block';
            if (protectedAction) {
                block.dataset.tideProtected = 'true';
                block.append(note(isStop(item) ? '已明确停做，不能在局部更新中自动恢复。' : '已按原处方保护；需修改时请提供新的明确条款。'));
                return block;
            }
            const fields = wrap('pfGrid2');
            const add = (name, title, control) => {
                control.dataset.field = name;
                fields.append(field(title, control));
            };
            const status = select('', isStop(item) ? 'dropped' : item.status, Object.entries(labels));
            const reference = live(rx?.actions).find(a => a.actionId && [item.actionId, item.progressesFrom].includes(a.actionId));
            if (isStop(item) || (reference && isStop(reference))) {
                status.value = 'dropped';
                status.disabled = true;
                block.append(note('已标明停做，不可通过普通编辑恢复。'));
            }
            add('status', '状态', status);
            add('name', '动作名', input('', item.name, 'text', { required: true }));
            add('bodyPart', '部位', input('', item.bodyPart));
            add('conditionId', '对应病症', select('', item.conditionId, [['', '未绑定'], ...conditions.map(c => [
                c.id || [c.type || 'other', c.label || '', c.addedAt || ''].join(':'), c.label
            ])]));
            add('painLevel', '疼痛', input('', item.painLevel ?? 0, 'number', { min: 0, max: 10 }));
            const other = new Map();
            for (const candidate of [...list, ...prescriptions.slice(0, 3).flatMap(w => live(w.actions))]) {
                if (candidate.actionId && candidate.actionId !== item.actionId && !other.has(candidate.actionId)) {
                    other.set(candidate.actionId, candidate.name);
                }
            }
            if (item.progressesFrom && !other.has(item.progressesFrom)) other.set(item.progressesFrom, '已归档关联');
            if (other.size) add('progressesFrom', '进阶自', select('', item.progressesFrom, [['', '无'], ...other]));
            const remove = btn('从草稿中删除', () => {
                if (isStop(item) || status.disabled || !host.confirm('仅从审阅草稿中移除此动作？')) return;
                api.collectRehabWeeklyReviewEdits(body);
                list.splice(index, 1);
                showReview();
            }, 'danger');
            remove.disabled = isStop(item) || status.disabled;
            block.append(fields, wrap('tideActions', remove));
            return block;
        });
        const next = btn('核对确认', () => {
            for (const control of body.querySelectorAll('input')) if (!control.reportValidity()) return;
            api.collectRehabWeeklyReviewEdits(body);
            showConfirmation();
        }, 'solid', 'pfRxReviewNext');
        next.disabled = !list.length;
        const review = card('差异审阅与核对', draft.weekStart + ' · ' + list.length + ' 项动作', [
            fold('查看原始处方文本', [el('pre', 'pfMonoBox', draft.rawText || '未记录原文')]),
            ...details, wrap('tideActions', next, btn('取消', () => go('current')))
        ]);
        body.replaceChildren(steps(1), review);
        page.closest('#profile')?.scrollTo(0, 0);
    }

    function showConfirmation() {
        const commit = btn('确认录入', async () => {
            if (saving || !page.isConnected || !draft?.actions?.length) return;
            if (api._dbWriteBlocked || api._readyState !== 'ready' || original !== JSON.stringify(api.db.health?.rehabWeekly) ||
                api._rehabWeeklyDraft !== draft) {
                host.toast?.show?.('处方已变更或暂不可写，请重新核对。', 'error');
                return;
            }
            saving = true;
            commit.disabled = true;
            try {
                await api.persistRehabWeeklyRecord(draft);
                if (!page.isConnected) return;
                resetDraft();
                page.dataset.tideRefresh = 'true';
                api.renderProfilePage();
                host.toast?.show?.('已录入本周康复处方', 'success');
            } catch {
                host.toast?.show?.('写入未完成，请核对本机资料后再试。', 'error');
            } finally {
                saving = false;
                commit.disabled = false;
            }
        }, 'solid', 'rehabSaveBtn');
        const content = card('核对确认生效', [draft.weekStart, '复诊 ' + (draft.visitDate || '待定')].join(' · '), [
            ...draft.actions.map(a => wrap('pfDiffItem' + (isStop(a) ? ' conflict' : ''), itemHead(a))),
            fold('查看结构化处方', [el('pre', 'pfMonoBox', JSON.stringify(draft, null, 2))]),
            fold('查看注入给 AI 的上下文', [el('pre', 'pfMonoBox', api.rehabWeeklyAiContextText(draft))]),
            wrap('tideActions', btn('返回核对', () => { if (!saving) showReview(); }), btn('取消', () => go('current')), commit)
        ]);
        body.replaceChildren(steps(2), content);
        page.closest('#profile')?.scrollTo(0, 0);
    }

    go('current');
    return page;
}
