import { profileTrainingSummary } from './tide-catalog.js';

const split = s => s.split(/[、,，\n]+/).map(x => x.trim()).filter(Boolean);
const words = a => Array.isArray(a) ? a.join('、') : a || '';
const sourceLabel = {
    doctor: '医生确诊', clinical: '医生确诊', clinician: '医生确诊',
    rehab: '康复师评估', self: '本人自述', self_reported: '本人自述'
};
const conditionKey = c => c.id || [c.type || 'other', c.label || '', c.addedAt || ''].join(':');

// Keep the compact training facts and both real report destinations below the
// frozen editor, not in place of its measurement or personal information cards.
export function healthPage(model, props, kit) {
    const { host, data, jump } = props;
    const { wrap, kv, el, note, card, input, field, select, btn, row, badge } = kit;
    const api = data();
    const health = api.db.health;
    const profile = health.profile || {};
    const baseline = JSON.stringify([profile, health.height]);
    const page = wrap('pfSectionGroup');
    page.dataset.tideHealth = '';
    const gender = profile.gender;
    const measured = model.weightLabel ? model.weightLabel + '（' + [model.weightDate, 'Records'].filter(Boolean).join(' · ') + '）' : '暂无体重测量记录（不编造）';
    const intent = (Array.isArray(health.bodyGoalDrafts) ? health.bodyGoalDrafts : [])
        .find(row => row?.id === (health.goalType || 'loss') && !row.deleted)?.intent;
    const goal = intent?.targetWeight ?? health.dietGoal?.targetWeight;
    const cm = health.height || model.height;
    const summary = kv([
        ['个人档案（静态资料）', [model.name, gender === 'male' ? '男' : gender === 'female' ? '女' : '性别未填',
            model.age ? model.age + ' 岁' : '年龄未填'].join(' · ')],
        ['最近有效测量（来自 Records）', measured],
        ['BMI 实时计算', cm && model.weight ? (model.weight / ((cm / 100) ** 2)).toFixed(1) : '缺失数据（不推算）'],
        ['体型目标值', goal ? '目标 ' + goal + ' kg' : '尚未设定目标体重']
    ]);
    page.append(card('档案、测量与目标区分', '只读测量与静态资料严格分离', [summary,
        note('编辑个人档案不会覆盖体重测量历史。若身高或体重缺失，界面保留空白与提示，绝不使用默认值填充。')]));

    const fields = [
        ['姓名 / 档案名', input('profName', profile.name ?? api.db.profile?.name, 'text', { placeholder: '如：林夏' })],
        ['性别', select('profGender', gender, [['', '未填写'], ['male', '男'], ['female', '女']])],
        ['年龄', input('profAge', model.age, 'number', { min: 10, max: 110 })],
        ['身高 (cm)', input('profHeight', cm, 'number', { min: 80, max: 240, step: 'any' })],
        ['静息心率 (bpm)', input('profRestHR', model.pulse, 'number', { min: 30, max: 140 })],
        ['药物 / 食物过敏（用「、」分隔）', input('profAllergies', words(profile.allergies))],
        ['食物不耐受', input('profIntolerance', words(profile.intolerances))],
        ['偏好运动（用「、」分隔）', input('profSports', words(profile.preferences?.sports))],
        ['训练习惯备注', input('profPreference', profile.preferences?.note)]
    ];
    const before = fields.map(([, n]) => n.value);
    const inputs = (start, end) => fields.slice(start, end).map(([label, n]) => field(label, n));
    const diff = note('');
    diff.id = 'pfHealthDiffSummary';
    diff.setAttribute('role', 'status');
    const cancel = btn('取消编辑', cancelEdits, '', 'pfHealthCancelBtn');
    const save = btn('确认保存档案', saveEdits, 'solid', 'pfHealthSaveBtn');
    page.append(card('基础信息编辑', '保存时显式列出变更字段，取消不写入', [
        wrap('tideForm', wrap('pfGrid2', ...inputs(0, 5)), diff, wrap('tideActions', cancel, save))
    ]));

    const conditions = [...(profile.conditions || [])];
    const exams = [...(profile.examResults || [])];
    const lists = [wrap('pfList'), wrap('pfList')];
    const add = (title, id, exam) => btn(title, event => edit(event.currentTarget, exam, -1), 'accent', id);
    page.append(card('诊断与训练限制', '支持新增、编辑、结案或删除历史诊断', [lists[0],
        note('医生确诊、康复师评估与用户自述不适分列来源保存。AI 不得自动生成正式医学诊断。')],
    add('新增诊断 / 症状限制', 'pfAddConditionBtn', false)),
    card('检查结果详情', '点击任意检查记录进入独立长文本编辑页', [lists[1]],
        add('新增检查结果', 'pfAddExamBtn', true)));
    page.append(card('过敏禁忌与运动偏好', '过敏/禁忌与一般喜好明确隔离', [
        wrap('tideForm', wrap('pfCard danger', el('strong', '', '安全禁忌：过敏与食物不耐受（不可与普通偏好混淆）'), ...inputs(5, 7)),
            wrap('pfCard inset', el('strong', '', '个人运动与时段偏好（一般倾向，非安全禁忌）'), ...inputs(7, 9),
                note('当前关联可用器材（与训练资源共享同一列表）：' + model.equipment.length + ' 件'),
                btn('前往器材设置管理可用器材', () => jump('equipment'))))
    ]));
    const log = profileTrainingSummary(api, host);
    page.append(card('训练与恢复概览', log.goalLabel || '仅统计已保存记录。', [
        kv([['本周训练', log.weekDone + ' 次'], ['周目标', log.weekDone + '/' + log.weekGoal + ' 次'],
            ['累计训练', log.total + ' 次'], ['恢复评估', log.recovery],
            ['最近疼痛反馈', log.pain == null ? '未记录' : log.pain + '/10']]),
        wrap('tideActions', btn('训练周总结', () => api.openWeeklySummarySheet?.()), btn('训练月总结', () => api.openMonthlySummarySheet?.()))
    ]));

    const dirtyText = el('small');
    const dirty = wrap('pfStickySaveBar', wrap('pfDirtyCopy', el('strong', '', '有未保存更改'), dirtyText),
        wrap('pfDirtyBtns', btn('放弃修改', cancelEdits), btn('保存更改', saveEdits, 'solid')));
    dirty.id = 'pfDirtyBar';
    dirty.setAttribute('role', 'region');
    dirty.setAttribute('aria-label', '未保存设置操作');
    page.append(dirty);
    let childOpen = false;
    let saving = false;
    let condChanged = false, examChanged = false;
    for (const [, control] of fields) {
        control.addEventListener('input', update);
        control.addEventListener('change', update);
    }
    paintRows();
    update();
    return page;

    function update() {
        const changes = fields.filter(([, control], index) => control.value !== before[index]).map(([label]) => label);
        if (condChanged) changes.push('诊断与限制');
        if (examChanged) changes.push('检查结果');
        dirty.hidden = !changes.length || childOpen;
        dirtyText.textContent = changes.join('、');
        diff.textContent = changes.length ? '待保存变更：' + dirtyText.textContent : '当前尚未改动任何字段（不编造缺失值）';
        page.dataset.tideDirty = String(changes.length > 0 || childOpen);
    }

    function paintRows() {
        [conditions, exams].forEach((items, kind) => {
            const list = lists[kind];
            list.replaceChildren();
            items.forEach((record, index) => {
                if (!record || record.deleted) return;
                const open = e => edit(e.currentTarget, Boolean(kind), index);
                if (kind) {
                    const condition = conditions.find(c => c && conditionKey(c) === record.conditionId);
                    const title = (record.item || record.type || '检查') + '（' + (record.bodyPart || '未指定部位') + '）';
                    list.append(row('clinical_notes', title, [record.result || record.summary, condition && '关联诊断：' + condition.label]
                        .filter(Boolean).join(' · '), record.date && badge(record.date), open));
                } else {
                    const details = [record.addedAt, record.bodyPart, record.status === 'resolved' && '已结束',
                        record.avoid?.length && '禁忌：' + words(record.avoid), record.note].filter(Boolean);
                    const line = row('shield', record.label || '未命名记录', details.join(' · '),
                        badge(sourceLabel[record.source] || record.sourceLabel || '来源未标明',
                            record.source === 'doctor' ? 'danger' : record.source === 'rehab' ? 'rehab' : 'warn'), open);
                    line.dataset.conditionId = record.id || '';
                    list.append(line);
                }
            });
            if (!list.childElementCount) list.append(note(kind ? '暂无影像或功能筛查记录。' : '暂无诊断或训练限制记录。'));
        });
    }

    function edit(trigger, isExam, index) {
        if (saving || childOpen) return;
        const list = isExam ? exams : conditions;
        const current = list[index];
        childOpen = true;
        update();
        openHealthDetail(page, trigger, kit, api, isExam, current, conditions, next => {
            childOpen = false;
            if (next !== undefined) {
                if (next === null) list.splice(index, 1);
                else if (index < 0) list.unshift(next);
                else list[index] = next;
                if (isExam) examChanged = true;
                else condChanged = true;
                paintRows();
                const fallback = page.querySelector(isExam ? '#pfAddExamBtn' : '#pfAddConditionBtn');
                fallback?.focus({ preventScroll: true });
            }
            update();
        });
    }

    function cancelEdits() {
        if (saving || childOpen) return;
        page.dataset.tideDirty = 'false';
        page.dataset.tideRefresh = 'true';
        api.renderProfilePage();
    }

    async function saveEdits() {
        if (saving || childOpen || dirty.hidden) return;
        if (api._dbWriteBlocked || api._readyState !== 'ready' || api.db.health !== health ||
            baseline !== JSON.stringify([health.profile || {}, health.height])) {
            host.toast?.show?.('档案已变更或暂不可写，未保存。请核对后重新打开。', 'error');
            return;
        }
        for (const [, n] of fields) if (!n.reportValidity()) return;
        const next = { ...profile };
        const changed = i => fields[i][1].value !== before[i];
        const value = i => fields[i][1].value.trim();
        const asNumber = i => value(i) === '' ? null : Number(value(i));
        if (changed(0)) next.name = value(0);
        if (changed(1)) next.gender = value(1);
        if (changed(2)) next.age = asNumber(2);
        if (changed(3)) next.heightCm = asNumber(3);
        if (changed(4)) next.vitals = { ...profile.vitals, restingHR: asNumber(4) };
        if (changed(5)) next.allergies = split(value(5));
        if (changed(6)) next.intolerances = split(value(6));
        if (changed(7) || changed(8)) next.preferences = { ...profile.preferences,
            ...(changed(7) ? { sports: split(value(7)) } : {}), ...(changed(8) ? { note: value(8) } : {}) };
        if (condChanged) next.conditions = conditions;
        if (examChanged || condChanged) next.examResults = exams.map(exam => {
            if (!exam?.conditionId || exam.deleted) return exam;
            const linked = conditions.find(c => c && conditionKey(c) === exam.conditionId);
            return linked ? { ...exam, conditionLabel: linked.label } : exam;
        });
        const previous = health.profile;
        const previousHeight = health.height;
        const controls = Array.from(page.querySelectorAll('button:enabled, input:enabled, select:enabled'));
        controls.forEach(control => { control.disabled = true; });
        saving = true;
        try {
            if (changed(3)) health.height = next.heightCm;
            api.touchRecord(next);
            health.profile = next;
            await api.saveAndBackup();
            if (page.isConnected) {
                page.dataset.tideDirty = 'false';
                page.dataset.tideRefresh = 'true';
                api.renderProfilePage();
                host.toast?.show?.('档案已保存', 'success');
            }
        } catch {
            if (health.profile === next) {
                health.profile = previous;
                if (changed(3)) health.height = previousHeight;
            }
            host.toast?.show?.('档案未完成保存，编辑内容仍在本页。', 'error');
        } finally {
            saving = false;
            controls.forEach(control => { control.disabled = false; });
        }
    }
}

function openHealthDetail(page, trigger, kit, api, exam, old, conditions, finish) {
    const { el, wrap, input, select, field, btn, icon } = kit;
    const host = page.ownerDocument.defaultView;
    const nav = host.navStack;
    const dialog = el('dialog', 'pfHealthSheet');
    dialog.id = 'pfHealthDetail';
    const date = api.logicalDateKey?.() || '';
    const record = old || {};
    const title = el('h2', '', exam ? (old ? '检查结果详情编辑' : '新增检查结果') :
        (old ? '编辑诊断与训练限制' : '新增诊断与训练限制'));
    title.id = 'pfHealthDetailTitle';
    dialog.setAttribute('aria-labelledby', title.id);
    const close = btn('', () => dismiss());
    close.className = 'pfHealthSheetClose';
    close.setAttribute('aria-label', '关闭');
    close.append(icon('close'));
    const form = wrap('tideForm');
    dialog.append(wrap('pfSheetHead', title, close), form);
    const grid = wrap('pfGrid2');
    form.append(grid);
    const controls = new Map();
    function add(key, label, control, compact = false) {
        controls.set(key, control);
        (compact ? grid : form).append(field(label, control));
    }
    if (exam) {
        add('item', '检查类型', input('pfExamType', record.item ?? record.type), true);
        add('date', '检查日期', input('pfExamDate', record.date ?? date, 'date'), true);
        add('bodyPart', '检查部位', input('pfExamPart', record.bodyPart), true);
        const refs = conditions.filter(c => c && !c.deleted).map(c => [conditionKey(c), c.label]);
        if (record.conditionId && !refs.some(([id]) => id === record.conditionId)) {
            refs.push([record.conditionId, record.conditionLabel || '已归档诊断']);
        }
        add('conditionId', '关联诊断', select('pfExamCondition', record.conditionId, [['', '不关联诊断'], ...refs]), true);
        add('result', '检查结果全文', input('pfExamSummary', record.result ?? record.summary, 'textarea', { rows: 6 }));
        add('note', '医生建议 / 备注', input('pfExamNote', record.note, 'textarea', { rows: 3 }));
    } else {
        const options = [['', '来源未标明'], ['doctor', '医生确诊（医学记录）'], ['rehab', '康复师评估'], ['self', '用户自述症状/不适']];
        if (record.source && !options.some(([key]) => key === record.source)) {
            options.push([record.source, sourceLabel[record.source] || record.sourceLabel || '保留原来源']);
        }
        add('source', '来源分类', select('pfCondSource', record.source, options), true);
        add('status', '状态', select('pfCondStatus', record.status, [['active', '当前生效'], ['resolved', '已结束 / 历史记录']]), true);
        add('bodyPart', '相关身体部位', input('pfCondPart', record.bodyPart), true);
        add('addedAt', '记录日期', input('pfCondDate', String(record.addedAt ?? date).slice(0, 10), 'date'), true);
        add('type', '类型', select('pfCondType', record.type, [['injury', '运动损伤'], ['chronic', '慢性病'],
            ['allergy', '过敏'], ['surgery', '手术史'], ['medication', '用药'], ['other', '其他']]), true);
        add('severity', '严重程度', select('pfCondSeverity', record.severity,
            [['mild', '轻'], ['moderate', '中'], ['severe', '重']]), true);
        add('label', '诊断或症状名称', input('pfCondLabel', record.label));
        add('avoid', '训练禁忌动作/负荷', input('pfCondAvoid', words(record.avoid)));
        add('note', '详细说明', input('pfCondNote', record.note, 'textarea', { rows: 3 }));
    }
    const initial = new Map([...controls].map(([key, control]) => [key, control.value]));
    const actions = wrap('tideActions');
    if (old) actions.append(btn(exam ? '删除此检查' : '删除此诊断', () => {
        if (host.confirm('从当前草稿移除此记录？确认保存档案后生效。')) dismiss(null);
    }, 'danger'));
    actions.append(btn('取消', () => dismiss()), btn(exam ? '保存检查结果' : '保存诊断', () => {
        const required = exam ? ['item', 'result'] : ['label'];
        for (const key of required) {
            const control = controls.get(key);
            if (!control.value.trim()) {
                control.setCustomValidity('请填写此项');
                control.reportValidity();
                control.setCustomValidity('');
                return;
            }
        }
        const next = { ...record };
        if (!next.id && !old) next.id = api.generateRecordId(exam ? 'exam' : 'cond');
        for (const [key, control] of controls) {
            if (old && control.value === initial.get(key)) continue;
            const value = control.value.trim();
            if (key === 'source') {
                if (value) { next.source = value; next.sourceLabel = sourceLabel[value] || record.sourceLabel; }
                else { delete next.source; delete next.sourceLabel; }
            } else if (key === 'conditionId') {
                next.conditionId = value;
                next.conditionLabel = conditions.find(c => c && conditionKey(c) === value)?.label || '';
            } else next[key] = key === 'avoid' ? split(value) : value;
        }
        dismiss(next);
    }, 'solid'));
    form.append(kit.note('保存到当前草稿后，还需确认保存档案。'), actions);
    let result;
    /** @param {Record<string, any> | null} [next] */
    function dismiss(next) {
        result = next;
        if (nav?.top?.()?.id === dialog.id) nav.requestClose('modal', dialog.id);
        else leave();
    }
    function leave() {
        dialog.close();
        dialog.remove();
        trigger.focus({ preventScroll: true });
        finish(result);
        return true;
    }
    dialog.addEventListener('cancel', e => { e.preventDefault(); dismiss(); });
    page.append(dialog);
    nav?.open?.('modal', dialog.id, leave);
    dialog.showModal();
}
