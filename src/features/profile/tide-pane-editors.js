import { profileTrainingSummary } from './tide-catalog.js';

export function renderHealthPane(model, props) {
    const { node, heading, chips, action, call, editor, summary, detail, data, host } = props;
    const profile = heading('基础资料', '档案与测量分开；不改历史体重。');
    profile.append(chips([
        ['姓名', model.name], ['最近体重', model.weightLabel || '未记录', model.weightDate],
        ['身高', model.heightLabel || '未记录'],
        ['BMI', model.bmi || '—'], ['年龄', model.age == null ? '—' : model.age + ' 岁'],
        ['静息心率', model.pulse == null ? '—' : model.pulse + ' bpm']
    ]));
    const tools = node('div', 'actions');
    tools.append(action('编辑档案', 'edit', editor('profileModal')),
        action('训练周总结', 'summarize', () => call('openWeeklySummarySheet')),
        action('训练月总结', 'calendar_month', () => call('openMonthlySummarySheet')));
    profile.append(tools);
    const conditions = heading('身体状况与检查', '未注明来源，不视为医生确诊。');
    conditions.dataset.tidePane = 'health-summary';
    const recordGroup = (title, rows, key) => {
        const fold = group(conditions.ownerDocument, title + ' · ' + rows.length + ' 条', [], true);
        fold.dataset.tideHealthCollection = key;
        if (rows.length) conditions.append(fold);
        return fold;
    };
    const findings = recordGroup('身体状况', model.conditions, 'conditions');
    const checks = recordGroup('检查结果', model.exams, 'exams');
    const sources = { doctor: '医生确诊', clinician: '医生确诊', clinical: '医生确诊', rehab: '康复评估', self: '本人自述', self_reported: '本人自述' };
    for (const condition of model.conditions) {
        const source = sources[condition.source] || '来源未标明';
        const line = summary(condition.label || '未命名记录', [source, condition.bodyPart].filter(Boolean).join(' · '));
        if (condition.note) line.append(detail(condition.note));
        if (Array.isArray(condition.avoid) && condition.avoid.length) line.append(detail('档案注明避免：' + condition.avoid.join('、')));
        findings.append(line);
    }
    for (const exam of model.exams) {
        const line = node('details', 'fact');
        line.append(node('summary', '', [exam.date, exam.item || '检查记录'].filter(Boolean).join(' · ')));
        if (exam.result) line.append(detail(exam.result));
        if (exam.note) line.append(detail(exam.note));
        checks.append(line);
    }
    if (!model.conditions.length && !model.exams.length) conditions.append(detail('暂无身体状况或检查记录。'));
    const preferences = heading('过敏、不耐受与偏好');
    preferences.append(detail('过敏或不耐受：' + (model.allergies.join('、') || '未记录')),
        detail('偏好运动：' + (model.sports.join('、') || '未记录')),
        detail('档案器材：' + (model.equipment.join('、') || '未记录')));
    const log = profileTrainingSummary(data(), host);
    const training = heading('训练与恢复概览', log.goalLabel || '仅统计已保存记录。');
    training.append(chips([['本周训练', log.weekDone + ' 次'], ['周目标', log.weekDone + '/' + log.weekGoal + ' 次'],
        ['累计训练', log.total + ' 次'], ['恢复评估', log.recovery],
        ['最近疼痛反馈', log.pain == null ? '未记录' : log.pain + '/10']]));
    return [profile, training, conditions, preferences];
}

export function renderRxPane(model, props) {
    const { node, heading, action, call, editor, summary, detail, menu, jump } = props;
    const latest = heading('康复周处方', model.rx
        ? [model.rxVersion && '版本 ' + model.rxVersion, '周开始 ' + model.week,
            model.rx.followUpDate && '复诊 ' + model.rx.followUpDate].filter(Boolean).join(' · ')
        : '暂无已录入的康复周处方。');
    const tools = node('div', 'actions');
    tools.append(action('录入周处方', 'edit_note', editor('rehabWeeklySheet')));
    if (model.rx) tools.append(action('核对本周处方', 'clinical_notes', editor('rehabWeeklySheet', model.week)));
    tools.append(action('查看处方动作库', 'exercise', () => jump('prescription-actions')));
    latest.append(tools);
    const actions = heading('本周动作与剂量', '已保存剂量；停做仍生效。');
    const items = Array.isArray(model.rx?.actions) ? model.rx.actions.filter(item => item && !item.deleted) : [];
    for (const item of items) {
        const status = item.status ? call('rehabStatusLabel', item.status) || item.status : '状态未记录';
        const dose = item.spec ? call('rehabSpecLabel', item.spec, item.status) : '剂量待补充';
        actions.append(summary(item.name || item.displayName || '未命名动作', [status, dose].filter(Boolean).join(' · ')));
    }
    if (!items.length) actions.append(detail('暂无可显示的动作。'));
    const archive = heading('既往记录', '按周归档，不是当前处方。');
    for (const week of model.prescriptions.slice(1)) archive.append(
        menu(week.weekStart, 'history', editor('rehabWeeklySheet', week.weekStart))
    );
    if (model.prescriptions.length <= 1) archive.append(detail('暂无既往周处方。'));
    return [latest, actions, archive];
}

function el(doc, tag, name, text) {
    const n = doc.createElement(tag);
    if (name) n.className = 'tide-pane-' + name;
    if (text) n.textContent = text;
    return n;
}

function group(doc, title, fields, disclosure = false) {
    const set = el(doc, disclosure ? 'details' : 'section', 'group');
    set.append(el(doc, disclosure ? 'summary' : 'h3', 'group-title', title), ...fields.filter(Boolean));
    return set;
}

function labels(root) {
    for (const field of root.querySelectorAll('.md-field')) {
        const input = field.querySelector('input[id], textarea[id], select[id]');
        const label = field.querySelector('label');
        if (input && label) label.htmlFor = input.id;
    }
}

export function layoutGoals(root, api, host) {
    const doc = root.ownerDocument;
    root.dataset.tidePane = 'goals';
    const grid = root.querySelector('.weightloss-form > .weightloss-grid');
    if (grid) {
        const budget = el(doc, 'div', 'budget-grid');
        const time = grid.querySelector('#planTrainMin')?.closest('.md-field');
        const days = grid.querySelector('#planWeeklyFreq')?.closest('.md-field');
        budget.append(...[time, days].filter(Boolean));
        grid.after(group(doc, '每周训练预算', [budget]));
        budget.addEventListener('input', event => {
            const field = /** @type {HTMLInputElement} */ (event.target);
            api.editBodyGoal?.(field.id, field.value);
        });
    }
    const safety = root.querySelector('.goal-safety-panel');
    if (safety) {
        const concern = safety.querySelector('[data-goal-safety-level]')?.dataset.goalSafetyLevel;
        const fold = /** @type {HTMLDetailsElement} */ (group(doc, '康复约束 · 按需查看', [], true));
        safety.before(fold);
        fold.append(safety);
        fold.open = concern === 'red';
        safety.querySelector('[data-goal-safety-action="plan"]')?.addEventListener('click', () => api.openPlanAiSheet?.('today', ['rehab', 'cut']));
        safety.querySelector('[data-goal-safety-action="rehab"]')?.addEventListener('click', event =>
            editHealthPane(api, host, event.currentTarget, 'rehabWeeklySheet'));
    }
    labels(root);
}

export function layoutSync(root, source, host) {
    const card = root.firstElementChild;
    if (!source || !card) return;
    const doc = root.ownerDocument;
    const clone = name => source.querySelector(name)?.cloneNode(true);
    card.dataset.tidePane = 'sync';
    const mode = group(doc, '数据保存方式', [clone(':scope > .md-field'), clone('#s3Fields'), clone('#webdavFields'), clone('#syncSpaceFields')]);
    const remote = group(doc, '云端操作', [clone('#syncIsolatedActions'), clone('#syncLegacyActions')]);
    remote.setAttribute('data-tide-remote', '');
    const diag = group(doc, '同步健康检查', [
        clone('[onclick="syncStatus.renderHealth?.()"]'), clone('#syncPwaHealth')
    ], true);
    const retry = clone('#syncRetryBtn');
    if (retry) diag.insertBefore(retry, diag.children[1] || null);
    const foot = el(doc, 'footer', 'savebar');
    foot.append(...[clone('#syncDetailStatus'), clone('[onclick="sync.saveConfig()"]')].filter(Boolean));
    card.replaceChildren(mode, remote, diag, foot);
    labels(card);
    host.sync?.initUI?.();
    host.syncStatus?.render?.();
    host.credentialFields?.init?.();
}

function reshuffleHealth(body, data) {
    const doc = body.ownerDocument;
    for (const old of body.querySelectorAll('.profile-form-health,.profile-form-exams,.profile-form-preference')) {
        const title = old.querySelector('h4');
        const fold = group(doc, '', [], true);
        if (title) fold.firstElementChild?.append(...title.childNodes);
        title?.remove();
        fold.append(...old.childNodes);
        old.replaceWith(fold);
        fold.addEventListener('toggle', () => { if ('open' in fold && fold.open) data.autoResizeProfileTextareas?.(fold); });
    }
    const basics = body.querySelector('.profile-form-basic');
    if (basics) basics.classList.add('tide-pane-group');
    const allergy = body.querySelector('.profile-form-allergy');
    if (allergy) allergy.classList.add('tide-pane-group');
    labels(body);
}

// Reflow the real controls in place; keep the sole authoritative save.
export function editHealthPane(data, host, trigger, id, week) {
    const rx = id === 'rehabWeeklySheet';
    const doc = trigger.ownerDocument;
    const closeOwner = rx ? 'closeRehabWeeklySheetInternal' : 'closeProfileModalInternal';
    if (rx) data.openRehabWeeklySheet?.(week);
    else data.openProfileModal?.();
    const overlay = doc.getElementById(id);
    const modal = overlay?.querySelector('.md-modal');
    const body = modal?.querySelector('.md-modal-body');
    const title = modal?.querySelector('h3');
    if (!overlay || !modal || !body || !title) throw new Error('Profile sheet unavailable');
    overlay.dataset.tidePane = rx ? 'rx-editor' : 'health-editor';
    title.id = id + 'Title';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', title.id);
    modal.querySelector('.md-modal-head [data-modal-close]')?.setAttribute('aria-label', '关闭');
    const save = /** @type {HTMLButtonElement|null} */ (modal.querySelector(rx ? '#rehabSaveBtn' : '[onclick*="saveProfileFromModal"]'));
    const foot = modal.querySelector('.md-modal-foot') || el(doc, 'footer', 'savebar');
    foot.classList.add('tide-pane-savebar');
    if (rx) {
        const old = save?.parentElement;
        const cancel = el(doc, 'button', 'button', '取消');
        cancel.type = 'button';
        cancel.setAttribute('data-modal-close', '');
        foot.append(cancel);
        if (save) { foot.append(save); old?.remove(); }
        modal.append(foot);
        const json = body.querySelector('#rehabRecordJson');
        if (json) {
            const info = group(doc, '查看结构化处方', [], true);
            json.before(info);
            info.append(json);
        }
        labels(body);
    } else reshuffleHealth(body, data);

    const stamp = () => JSON.stringify([...modal.querySelectorAll('input, select, textarea')].map(control => {
        const field = /** @type {HTMLInputElement} */ (control);
        return [field.value, field.checked];
    }));
    const initial = stamp();
    let savedRx = false;
    let discard = false;
    const nav = host.navStack;
    const prompt = el(doc, 'div', 'discard');
    const message = el(doc, 'strong', '', rx ? '放弃草稿？已保存处方不会改变。' : '放弃尚未保存的编辑？');
    const keep = el(doc, 'button', 'button', '继续编辑');
    const drop = el(doc, 'button', 'button', '放弃更改');
    keep.type = drop.type = 'button';
    prompt.setAttribute('role', 'region');
    prompt.setAttribute('aria-label', '未保存的更改');
    prompt.hidden = true;
    prompt.append(message, keep, drop);
    foot.prepend(prompt);
    const close = () => {
        if (!discard && !savedRx && !(save?.disabled && !rx) && (initial !== stamp())) {
            prompt.hidden = false;
            keep.focus({ preventScroll: true });
            return false;
        }
        const out = data[closeOwner]?.();
        if (trigger.isConnected) trigger.focus({ preventScroll: true });
        return out !== false;
    };
    const request = () => nav?.top?.()?.id === id ? nav.requestClose('modal', id) : close();
    nav?.open?.('modal', id, close);
    overlay.addEventListener('click', event => {
        const target = /** @type {Element} */ (event.target);
        if (target === overlay || target.closest('[data-modal-close]')) {
            event.preventDefault();
            event.stopImmediatePropagation();
            if (rx || !save?.disabled) request();
        }
    }, true);
    save?.addEventListener('click', () => {
        if (rx) { savedRx = true; host.queueMicrotask(() => { savedRx = false; }); }
    }, true);
    keep.addEventListener('click', () => {
        prompt.hidden = true;
        modal.querySelector('[data-modal-close]')?.focus?.({ preventScroll: true });
    });
    drop.addEventListener('click', () => { discard = true; request(); });
}
