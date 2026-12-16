/* Rehab Tide Phase 04 — P02 健康档案（基础信息、诊断、检查长文、过敏与偏好）与多目标/体型方案 */
(() => {
  'use strict';

  function renderProfile(app) {
    const { el, button, makeCard, makeRow, makeTag, makeFold, sheet, notify } = app;
    const h = app.state.health;
    const p = h.profile;
    const latestW = app.getLatestWeight();
    const host = el('div', 'pfSectionGroup');

    // 本地草稿用于检测未保存改动（编辑时显式对比原始值）
    const draft = app.F.DEEP_CLONE({
      name: p.name || '',
      gender: p.gender || '',
      age: p.age ?? '',
      heightCm: p.heightCm ?? '',
      restingHr: p.restingHr ?? '',
      allergiesText: (p.allergies || []).join('、'),
      intolerancesText: (p.intolerances || []).join('、'),
      sportsText: (p.preferences?.sports || []).join('、'),
      equipNote: p.preferences?.note || '',
    });

    const origSnapshot = JSON.stringify(draft);

    function computeDiffLabels() {
      const diffs = [];
      if (draft.name.trim() !== (p.name || '')) diffs.push('姓名/称呼');
      if (draft.gender !== (p.gender || '')) diffs.push('性别');
      if (String(draft.age) !== String(p.age ?? '')) diffs.push('年龄');
      if (String(draft.heightCm) !== String(p.heightCm ?? '')) diffs.push('身高');
      if (String(draft.restingHr) !== String(p.restingHr ?? '')) diffs.push('静息心率');
      if (draft.allergiesText !== (p.allergies || []).join('、')) diffs.push('过敏项');
      if (draft.intolerancesText !== (p.intolerances || []).join('、')) diffs.push('食物不耐受');
      if (draft.sportsText !== (p.preferences?.sports || []).join('、')) diffs.push('偏好运动');
      if (draft.equipNote !== (p.preferences?.note || '')) diffs.push('训练时段备注');
      return diffs;
    }

    function commitDraft() {
      const prev = app.F.DEEP_CLONE(p);
      p.name = draft.name.trim() || prev.name;
      p.gender = draft.gender;
      p.age = draft.age === '' ? null : Math.max(10, Math.min(110, Number(draft.age)));
      p.heightCm = draft.heightCm === '' ? null : Math.max(80, Math.min(240, Number(draft.heightCm)));
      p.restingHr = draft.restingHr === '' ? null : Math.max(30, Math.min(140, Number(draft.restingHr)));
      const splitCn = (s) => String(s || '').split(/[、,，\n]+/).map((x) => x.trim()).filter(Boolean);
      p.allergies = splitCn(draft.allergiesText);
      p.intolerances = splitCn(draft.intolerancesText);
      p.preferences = {
        ...p.preferences,
        sports: splitCn(draft.sportsText),
        note: draft.equipNote.trim(),
      };
      // 注意：严禁覆盖或清除 diagnoses / examResults / weights 历史
      app.clearDirty();
      app.render();
      return true;
    }

    function onFieldEdit() {
      const diffs = computeDiffLabels();
      if (JSON.stringify(draft) !== origSnapshot && diffs.length) {
        app.markDirty(
          'health-profile',
          `已修改：${diffs.join('、')}`,
          commitDraft,
          () => app.render(),
        );
      } else {
        app.clearDirty();
      }
      diffSummaryEl.textContent = diffs.length ? `待保存变更：${diffs.join('、')}` : '当前尚未改动任何字段（不编造缺失值）';
    }

    // 1. 档案 vs 测量 vs 目标 区分卡
    const measGrid = el('div', 'pfKvGrid');
    const bmiText = latestW && p.heightCm ? (latestW.weight / ((p.heightCm / 100) ** 2)).toFixed(1) : '缺失数据（不推算）';
    [
      ['个人档案（静态资料）', `${p.name || '未填'} · ${p.gender === 'male' ? '男' : p.gender === 'female' ? '女' : '性别未填'} · ${p.age ? `${p.age} 岁` : '年龄未填'}`],
      ['最近有效测量（来自 Records）', latestW ? `${latestW.weight.toFixed(1)} kg（${latestW.date} · ${latestW.source}）` : '暂无体重测量记录（不编造）'],
      ['BMI 实时计算', bmiText],
      ['体型目标值', h.bodyGoal.targetWeightKg ? `目标 ${h.bodyGoal.targetWeightKg} kg` : '尚未设定目标体重'],
    ].forEach(([k, v]) => {
      const c = el('div', 'pfKvCell');
      c.append(el('span', '', k), el('strong', '', v));
      measGrid.append(c);
    });
    const sourceNote = el('p', 'note', '编辑个人档案不会覆盖体重测量历史。若身高或体重缺失，界面保留空白与提示，绝不使用默认值填充。');
    host.append(makeCard('档案、测量与目标区分', '只读测量与静态资料严格分离', [measGrid, sourceNote]));

    // 2. 基础信息编辑表单
    const form = el('div', 'tideForm');
    const grid = el('div', 'pfGrid2');

    function addInput(labelText, key, type = 'text', placeholder = '未填写', attrs = {}) {
      const f = el('label', 'tideField');
      f.append(el('span', '', labelText));
      const inp = el('input', 'tideInput');
      inp.type = type;
      inp.value = draft[key];
      inp.placeholder = placeholder;
      inp.id = `pfHealth_${key}`;
      Object.entries(attrs).forEach(([k, v]) => inp.setAttribute(k, v));
      inp.addEventListener('input', () => {
        draft[key] = inp.value;
        onFieldEdit();
      });
      f.append(inp);
      return f;
    }

    const genderWrap = el('label', 'tideField');
    genderWrap.append(el('span', '', '性别'));
    const gSel = el('select', 'tideSelect');
    gSel.id = 'pfHealth_gender';
    [['', '未填写'], ['male', '男'], ['female', '女']].forEach(([val, txt]) => {
      const opt = el('option', '', txt);
      opt.value = val;
      if (draft.gender === val) opt.selected = true;
      gSel.append(opt);
    });
    gSel.addEventListener('change', () => {
      draft.gender = gSel.value;
      onFieldEdit();
    });
    genderWrap.append(gSel);

    grid.append(
      addInput('姓名 / 档案名', 'name', 'text', '如：林夏'),
      genderWrap,
      addInput('年龄', 'age', 'number', '未填写', { min: 10, max: 110 }),
      addInput('身高 (cm)', 'heightCm', 'number', '未填写（不编造）', { min: 80, max: 240 }),
      addInput('静息心率 (bpm)', 'restingHr', 'number', '未填写', { min: 30, max: 140 }),
    );
    const diffSummaryEl = el('p', 'note', '当前尚未改动任何字段（不编造缺失值）');
    diffSummaryEl.id = 'pfHealthDiffSummary';

    const formActions = el('div', 'tideActions');
    const cancelBtn = button('取消编辑', 'tideMiniBtn', () => {
      app.clearDirty();
      app.render();
      notify('已取消，未写入任何修改');
    });
    cancelBtn.id = 'pfHealthCancelBtn';
    const saveBtn = button('确认保存档案', 'tideMiniBtn solid', () => {
      const diffs = computeDiffLabels();
      if (!diffs.length) {
        notify('未检测到字段改动');
        return;
      }
      commitDraft();
      notify(`已保存：${diffs.join('、')}`);
    });
    saveBtn.id = 'pfHealthSaveBtn';
    formActions.append(cancelBtn, saveBtn);
    form.append(grid, diffSummaryEl, formActions);
    host.append(makeCard('基础信息编辑', '保存时显式列出变更字段，取消不写入', [form]));

    // 3. 诊断与训练限制（严格区分来源，AI 不可自动生成正式医学诊断）
    const addCondBtn = button('新增诊断 / 症状限制', 'tideMiniBtn accent', () => openConditionSheet(app, null));
    addCondBtn.id = 'pfAddConditionBtn';
    const condNodes = [];
    if (!p.conditions.length) {
      condNodes.push(el('p', 'note', '暂无诊断或训练限制记录。'));
    } else {
      const list = el('div', 'pfList');
      p.conditions.forEach((c) => {
        const srcTone = c.source === 'doctor' ? 'danger' : c.source === 'rehab' ? 'rehab' : 'warn';
        const statusTone = c.status === 'resolved' ? '' : srcTone;
        list.append(makeRow({
          icon: c.status === 'resolved' ? 'checkCircle' : 'alert',
          tone: c.status === 'resolved' ? 'ok' : 'warn',
          title: `${c.label}（${c.bodyPart || '全身'}）`,
          badge: c.sourceLabel || (c.source === 'doctor' ? '医生确诊' : c.source === 'rehab' ? '康复师评估' : '用户自述'),
          badgeTone: statusTone,
          extraBadges: c.status === 'resolved' ? [['已结束', 'ok']] : [],
          sub: `${c.addedAt}${c.avoid?.length ? ` · 禁忌：${c.avoid.join('、')}` : ''}${c.note ? ` · ${c.note}` : ''}`,
          status: c.status === 'resolved' ? '已结案' : '生效中',
          onClick: () => openConditionSheet(app, c),
        }));
      });
      condNodes.push(list);
    }
    condNodes.push(el('p', 'note', '安全规则：医生确诊、康复师评估与用户自述不适分列来源保存；AI 不得自动生成正式医学诊断。'));
    host.append(makeCard('诊断与训练限制', '支持新增、编辑、结案或删除历史诊断', condNodes, { headAction: addCondBtn }));

    // 4. 检查结果（独立详情页编辑长文，不压缩成无上下文短标签）
    const addExamBtn = button('新增检查结果', 'tideMiniBtn accent', () => openExamSheet(app, null));
    addExamBtn.id = 'pfAddExamBtn';
    const examNodes = [];
    if (!p.examResults.length) {
      examNodes.push(el('p', 'note', '暂无影像或功能筛查记录。'));
    } else {
      const list = el('div', 'pfList');
      p.examResults.forEach((ex) => {
        const linked = p.conditions.find((c) => c.id === ex.conditionId);
        list.append(makeRow({
          icon: 'fileText',
          title: `${ex.type}（${ex.bodyPart || '未指定部位'}）`,
          badge: ex.date,
          sub: `${ex.summary}${linked ? ` · 关联诊断：${linked.label}` : ''}`,
          onClick: () => openExamSheet(app, ex),
        }));
      });
      examNodes.push(list);
    }
    host.append(makeCard('检查结果详情', '点击任意检查记录进入独立长文本编辑页', examNodes, { headAction: addExamBtn }));

    // 5. 过敏与普通偏好（严格语义隔离）
    const allergyForm = el('div', 'tideForm');
    const allergyCardBox = el('div', 'pfCard danger');
    allergyCardBox.append(
      el('strong', '', '安全禁忌：过敏与食物不耐受（不可与普通偏好混淆）'),
    );
    const fAllergy = addInput('药物 / 食物过敏（用「、」分隔）', 'allergiesText', 'text', '无记录');
    const fIntol = addInput('食物不耐受', 'intolerancesText', 'text', '无记录');
    allergyCardBox.append(fAllergy, fIntol);

    const prefBox = el('div', 'pfCard inset');
    prefBox.append(el('strong', '', '个人运动与时段偏好（一般倾向，非安全禁忌）'));
    const fSports = addInput('偏好运动（用「、」分隔）', 'sportsText', 'text', '如：游泳、单车');
    const fNote = addInput('训练习惯备注', 'equipNote', 'text', '如：晚间训练偏好');
    const eqSummary = el('p', 'note', `当前关联可用器材（与训练资源共享同一列表）：${(p.preferences?.equipment || []).length} 件`);
    const eqJump = button('前往器材设置管理可用器材', 'tideMiniBtn', () => app.navigate('equipment'));
    prefBox.append(fSports, fNote, eqSummary, eqJump);

    allergyForm.append(allergyCardBox, prefBox);
    host.append(makeCard('过敏禁忌与运动偏好', '过敏/禁忌与一般喜好明确隔离', [allergyForm]));

    return host;
  }

  function openConditionSheet(app, existing) {
    const { el, button, sheet, notify } = app;
    const isNew = !existing;
    const c = existing ? app.F.DEEP_CLONE(existing) : {
      id: `cond-${Date.now()}`,
      type: 'injury',
      severity: 'mild',
      status: 'active',
      source: 'self',
      sourceLabel: '用户自述不适',
      addedAt: app.state.today,
      bodyPart: '',
      label: '',
      avoid: [],
      note: '',
    };

    const form = el('div', 'tideForm');
    const srcSel = el('select', 'tideSelect');
    srcSel.id = 'pfCondSource';
    [['doctor', '医生确诊（医学记录）'], ['rehab', '康复师评估'], ['self', '用户自述症状/不适']].forEach(([v, l]) => {
      const o = el('option', '', l);
      o.value = v;
      if (c.source === v) o.selected = true;
      srcSel.append(o);
    });
    const fSrc = el('label', 'tideField');
    fSrc.append(el('span', '', '来源分类（禁止选“AI 生成”）'), srcSel);

    const statusSel = el('select', 'tideSelect');
    statusSel.id = 'pfCondStatus';
    [['active', '当前生效'], ['resolved', '已结束 / 历史记录']].forEach(([v, l]) => {
      const o = el('option', '', l);
      o.value = v;
      if (c.status === v) o.selected = true;
      statusSel.append(o);
    });
    const fStat = el('label', 'tideField');
    fStat.append(el('span', '', '状态'), statusSel);

    const partInp = el('input', 'tideInput');
    partInp.id = 'pfCondPart';
    partInp.value = c.bodyPart || '';
    partInp.placeholder = '如：右膝、左踝';
    const fPart = el('label', 'tideField');
    fPart.append(el('span', '', '相关身体部位'), partInp);

    const dateInp = el('input', 'tideInput');
    dateInp.type = 'date';
    dateInp.value = c.addedAt || app.state.today;
    const fDate = el('label', 'tideField');
    fDate.append(el('span', '', '记录日期'), dateInp);

    const labelInp = el('input', 'tideInput');
    labelInp.id = 'pfCondLabel';
    labelInp.value = c.label || '';
    labelInp.placeholder = '如：右膝前侧上下楼轻微牵扯感';
    const fLabel = el('label', 'tideField');
    fLabel.append(el('span', '', '诊断或症状名称'), labelInp);

    const avoidInp = el('input', 'tideInput');
    avoidInp.id = 'pfCondAvoid';
    avoidInp.value = (c.avoid || []).join('、');
    avoidInp.placeholder = '用「、」分隔，如：单脚跳、深蹲弹震';
    const fAvoid = el('label', 'tideField');
    fAvoid.append(el('span', '', '训练禁忌动作/负荷'), avoidInp);

    const noteInp = el('textarea', 'tideTextarea');
    noteInp.id = 'pfCondNote';
    noteInp.value = c.note || '';
    noteInp.placeholder = '补充说明、复查节点等';
    const fNote = el('label', 'tideField');
    fNote.append(el('span', '', '详细说明'), noteInp);

    const row2 = el('div', 'pfGrid2');
    row2.append(fSrc, fStat, fPart, fDate);

    const btns = el('div', 'tideActions');
    if (!isNew) {
      btns.append(button('删除此诊断', 'tideMiniBtn danger', () => {
        app.state.health.profile.conditions = app.state.health.profile.conditions.filter((x) => x.id !== c.id);
        sheet.dismiss('已删除该诊断记录');
        app.render();
      }));
    }
    btns.append(
      button('取消', 'tideMiniBtn', () => sheet.dismiss()),
      button('保存诊断', 'tideMiniBtn solid', () => {
        const title = labelInp.value.trim();
        if (!title) { notify('请填写诊断或症状名称'); return; }
        const srcMap = { doctor: '医生确诊', rehab: '康复师评估', self: '用户自述不适' };
        c.source = srcSel.value;
        c.sourceLabel = srcMap[c.source] || '用户自述';
        c.status = statusSel.value;
        c.bodyPart = partInp.value.trim();
        c.addedAt = dateInp.value || app.state.today;
        c.label = title;
        c.avoid = avoidInp.value.split(/[、,，]+/).map((x) => x.trim()).filter(Boolean);
        c.note = noteInp.value.trim();
        const list = app.state.health.profile.conditions;
        const idx = list.findIndex((x) => x.id === c.id);
        if (idx >= 0) list[idx] = c;
        else list.unshift(c);
        sheet.dismiss(isNew ? '已新增诊断记录' : '已更新诊断记录');
        app.render();
      }),
    );

    form.append(row2, fLabel, fAvoid, fNote, btns);
    sheet.present(isNew ? '新增诊断与训练限制' : '编辑诊断与训练限制', form);
  }

  function openExamSheet(app, existing) {
    const { el, button, sheet, notify } = app;
    const isNew = !existing;
    const ex = existing ? app.F.DEEP_CLONE(existing) : {
      id: `exam-${Date.now()}`,
      date: app.state.today,
      type: '',
      bodyPart: '',
      conditionId: '',
      summary: '',
      note: '',
    };

    const form = el('div', 'tideForm');
    const typeInp = el('input', 'tideInput');
    typeInp.id = 'pfExamType';
    typeInp.value = ex.type;
    typeInp.placeholder = '如：右膝 MRI、超声或体态评估';
    const partInp = el('input', 'tideInput');
    partInp.id = 'pfExamPart';
    partInp.value = ex.bodyPart;
    partInp.placeholder = '如：右膝';
    const dateInp = el('input', 'tideInput');
    dateInp.type = 'date';
    dateInp.value = ex.date;

    const condSel = el('select', 'tideSelect');
    const noneOpt = el('option', '', '不关联诊断');
    noneOpt.value = '';
    condSel.append(noneOpt);
    app.state.health.profile.conditions.forEach((c) => {
      const o = el('option', '', `${c.label} (${c.sourceLabel})`);
      o.value = c.id;
      if (ex.conditionId === c.id) o.selected = true;
      condSel.append(o);
    });

    const sumInp = el('textarea', 'tideTextarea');
    sumInp.id = 'pfExamSummary';
    sumInp.value = ex.summary;
    sumInp.placeholder = '完整记录检查结论原文…';
    const noteInp = el('textarea', 'tideTextarea');
    noteInp.id = 'pfExamNote';
    noteInp.value = ex.note;
    noteInp.placeholder = '医生口头建议或后续复查备忘…';

    const grid = el('div', 'pfGrid2');
    const wrap = (lbl, node) => {
      const f = el('label', 'tideField');
      f.append(el('span', '', lbl), node);
      return f;
    };
    grid.append(wrap('检查类型', typeInp), wrap('检查日期', dateInp), wrap('检查部位', partInp), wrap('关联诊断', condSel));

    const btns = el('div', 'tideActions');
    if (!isNew) {
      btns.append(button('删除此检查', 'tideMiniBtn danger', () => {
        app.state.health.profile.examResults = app.state.health.profile.examResults.filter((x) => x.id !== ex.id);
        sheet.dismiss('已删除检查结果');
        app.render();
      }));
    }
    btns.append(
      button('取消', 'tideMiniBtn', () => sheet.dismiss()),
      button('保存检查结果', 'tideMiniBtn solid', () => {
        if (!typeInp.value.trim() || !sumInp.value.trim()) {
          notify('请填写检查类型与检查结果内容');
          return;
        }
        ex.type = typeInp.value.trim();
        ex.bodyPart = partInp.value.trim();
        ex.date = dateInp.value || app.state.today;
        ex.conditionId = condSel.value;
        ex.summary = sumInp.value.trim();
        ex.note = noteInp.value.trim();
        const list = app.state.health.profile.examResults;
        const idx = list.findIndex((x) => x.id === ex.id);
        if (idx >= 0) list[idx] = ex;
        else list.unshift(ex);
        sheet.dismiss('已保存检查结果');
        app.render();
      }),
    );

    form.append(grid, wrap('检查结果全文', sumInp), wrap('医生建议 / 备注', noteInp), btns);
    sheet.present(isNew ? '新增检查结果' : '检查结果详情编辑', form);
  }

  /* ---------- 07. 健康目标与体型管理（多目标独立预算 + 体型目标方案预览） ---------- */
  function renderGoals(app) {
    const { el, button, makeCard, makeTag, makeSwitch, sheet, notify } = app;
    const h = app.state.health;
    const host = el('div', 'pfSectionGroup');

    // 7.2 & 7.3 多目标独立设置（紧凑列表 + 按需展开阶段目标与约束）
    const addGoalBtn = button('新增训练目标', 'tideMiniBtn accent', () => openGoalEditorSheet(app, null));
    addGoalBtn.id = 'pfAddGoalBtn';

    const goalList = el('div', 'tideForm');
    if (!h.trainingGoals.length) {
      goalList.append(el('p', 'note', '当前未设置任何训练目标。你可以分别添加康复、力量、有氧减脂或柔韧目标，互不排斥。'));
    } else {
      h.trainingGoals.forEach((g) => {
        const box = el('div', 'pfCard inset pfGoalCard compact');
        box.dataset.goalId = g.id;
        const head = el('div', 'pfCardHead');
        const title = el('div', 'pfCardTitle');
        const tLine = el('div', 'pfRowTitleLine');
        tLine.append(
          el('strong', '', g.label),
          makeTag(g.paused ? '已暂停（保留配置）' : g.enabled ? '已启用' : '已停用', g.paused ? 'warn' : g.enabled ? 'ok' : ''),
          makeTag(`优先级 ${g.priority}`, 'accent'),
        );
        title.append(tLine);

        const sw = makeSwitch(g.enabled && !g.paused, `启用或暂停${g.label}`, (on) => {
          if (on) {
            g.enabled = true;
            g.paused = false;
          } else {
            g.paused = true; // 暂停时完整保留原有单次时长与频率
          }
          app.render();
          notify(on ? `已恢复「${g.label}」` : `已暂停「${g.label}」（原有分钟与频率配置已保留）`);
        });
        sw.id = `pfGoalSwitch_${g.id}`;
        head.append(title, sw);

        // 独立单次时长 & 每周频率直接可见可编辑
        const ctrlGrid = el('div', 'pfGoalInlineInputs');
        const minField = el('label', 'pfGoalMiniField');
        minField.append(el('span', '', '单次(分)'));
        const minInp = el('input', 'tideInput');
        minInp.type = 'number';
        minInp.min = 5;
        minInp.max = 180;
        minInp.id = `pfGoalMin_${g.id}`;
        minInp.setAttribute('aria-label', `${g.label} 单次目标时长`);
        minInp.value = String(g.sessionMinutes);
        minInp.addEventListener('change', () => {
          const val = Math.max(5, Math.min(180, Math.round(Number(minInp.value) || g.sessionMinutes)));
          g.sessionMinutes = val;
          app.render();
          notify(`已更新「${g.label}」单次目标为 ${val} 分钟（其他目标不变）`);
        });
        minField.append(minInp);

        const freqField = el('label', 'pfGoalMiniField');
        freqField.append(el('span', '', '每周(次)'));
        const freqInp = el('input', 'tideInput');
        freqInp.type = 'number';
        freqInp.min = 1;
        freqInp.max = 14;
        freqInp.id = `pfGoalFreq_${g.id}`;
        freqInp.setAttribute('aria-label', `${g.label} 每周目标频率`);
        freqInp.value = String(g.weeklyFreq);
        freqInp.addEventListener('change', () => {
          const val = Math.max(1, Math.min(14, Math.round(Number(freqInp.value) || g.weeklyFreq)));
          g.weeklyFreq = val;
          app.render();
          notify(`已更新「${g.label}」每周频率为 ${val} 次（其他目标不变）`);
        });
        freqField.append(freqInp);

        ctrlGrid.append(minField, freqField);

        // 阶段目标与详细约束按需展开
        const more = el('details', 'pfGoalMore');
        const moreSum = el('summary');
        moreSum.append(
          el('span', '', `展开阶段目标与约束 · 周贡献 ${g.sessionMinutes * g.weeklyFreq} 分钟`),
          el('span', '', '详情'),
        );
        const moreBody = el('div', 'pfGoalMoreBody');
        moreBody.append(
          el('small', 'secondary', `阶段目标：${g.stageTarget || '未填写'}`),
          el('small', 'secondary', `限制与偏好：${g.constraints || '暂无额外限制'}`),
          el('div', 'tideActions', '').append ? (() => {
            const d = el('div', 'tideActions');
            const eBtn = button('编辑详情与约束', 'tideMiniBtn', () => openGoalEditorSheet(app, g));
            eBtn.id = `pfGoalEdit_${g.id}`;
            d.append(eBtn);
            return d;
          })() : button('编辑详情与约束', 'tideMiniBtn', () => openGoalEditorSheet(app, g)),
        );
        more.append(moreSum, moreBody);

        box.append(head, ctrlGrid, more);
        goalList.append(box);
      });
    }

    // 7.3 共享训练与总预算说明（绝不直接把各目标时间相加当成真实执行时长）
    const activeGoals = h.trainingGoals.filter((g) => g.enabled && !g.paused);
    const rawSum = activeGoals.reduce((sum, g) => sum + g.sessionMinutes * g.weeklyFreq, 0);
    const budgetGrid = el('div', 'pfKvGrid');
    [
      ['各目标独立时长之和', `${rawSum} 分钟/周`],
      ['每周实际可用时间预算', `${h.weeklyAvailableMinutes ?? '未设'} 分钟/周`],
      ['共享动作去重口径', '排程时按同日共享动作实算，不用固定比例扣减'],
      ['本周计划 / 实际完成次数', `${h.weeklyActualStats.plannedSessions} 次计划 · ${h.weeklyActualStats.completedSessions} 次已完成`],
    ].forEach(([k, v]) => {
      const c = el('div', 'pfKvCell');
      c.append(el('span', '', k), el('strong', '', v));
      budgetGrid.append(c);
    });

    const availWrap = el('label', 'tideField');
    availWrap.append(el('span', '', '每周实际可用总训练时间（分钟）'));
    const availInp = el('input', 'tideInput');
    availInp.type = 'number';
    availInp.min = 30;
    availInp.max = 1500;
    availInp.id = 'pfWeeklyAvailMinInp';
    availInp.value = h.weeklyAvailableMinutes ?? '';
    availInp.addEventListener('change', () => {
      const nextAvail = Math.max(30, Math.min(1500, Math.round(Number(availInp.value) || 280)));
      h.weeklyAvailableMinutes = nextAvail;
      if (h.availability) h.availability.weeklyAvailableMinutes = nextAvail;
      app.render();
      notify('已更新每周实际可用预算（各目标独立预算保持不变）');
    });
    availWrap.append(availInp);

    const openStudioBtn = button('前往 Plan Studio 安排周期与日程 →', 'tideMiniBtn', () => {
      app.persistConfirmedState?.();
      location.href = 'plan-studio.html?from=profile&view=goals';
    });
    openStudioBtn.id = 'pfGoalsToStudioBtn';
    const goalHeaderActs = el('div', 'tideActions');
    goalHeaderActs.append(openStudioBtn, addGoalBtn);

    host.append(makeCard(
      '多目标独立预算（非互斥多选）',
      '各目标拥有独立单次时长、每周频率与暂停保留设置；Plan Studio 按此处配置执行动作去重',
      [goalList, availWrap, budgetGrid],
      { badge: '新增设计', badgeTone: 'newDesign', headAction: goalHeaderActs },
    ));

    // 7.1 & 7.4 体型目标与自由周期设定（严禁最短两周或 7 天强制下限）
    const bg = h.bodyGoal;
    const latestW = app.getLatestWeight();
    const calc = window.TideShell?.bodyGoalCalc;
    const todayKey = calc?.localDateKey?.() || app.state.today;
    const curRx = app.state.prescriptions?.weeks?.find((w) => w.isCurrent);
    const hasActiveRxConstraint = Boolean(curRx && curRx.actions?.some((a) => a.status !== 'stopped'));
    const syncCycleFromDays = (daysVal, unit = 'days') => {
      const d = Math.max(1, Math.round(Number(daysVal) || 1));
      bg.desiredDurationDays = d;
      bg.desiredTargetDate = calc ? calc.addDays(todayKey, d) : bg.desiredTargetDate;
      bg.durationInputUnit = unit;
      if (bg.dietGoal) {
        bg.staleNeedsReeval = true;
        bg.dietGoal.needsReeval = true;
      }
      bg.previewPlan = null;
    };

    const dirSeg = el('div', 'pfSeg');
    [['loss', '减脂 / 减重'], ['gain', '增肌'], ['maintain', '维持体重']].forEach(([val, lbl]) => {
      const b = button(lbl, '', () => {
        bg.goalType = val;
        if (bg.dietGoal) {
          bg.staleNeedsReeval = true;
          bg.dietGoal.needsReeval = true;
        }
        bg.previewPlan = null;
        // 切换营养目标方向绝不清除训练目标！
        app.render();
        notify(`已切换体型营养方向为「${lbl}」，已启用的训练目标保持不变`);
      });
      b.id = `pfBodyDir_${val}`;
      b.setAttribute('aria-pressed', String(bg.goalType === val));
      dirSeg.append(b);
    });

    const bgGrid = el('div', 'pfGrid2');
    const curWInfo = el('div', 'pfKvCell');
    curWInfo.append(el('span', '', '当前体重与测量日期（只读来自 Records）'), el('strong', '', latestW ? `${latestW.weight.toFixed(1)} kg（${latestW.date}）` : '暂无测量记录（不编造）'));

    const twWrap = el('label', 'tideField');
    twWrap.append(el('span', '', '目标体重 (kg)'));
    const twInp = el('input', 'tideInput');
    twInp.type = 'number';
    twInp.step = '0.1';
    twInp.id = 'pfBodyTargetWeightInp';
    twInp.value = bg.targetWeightKg ?? '';
    twInp.placeholder = '未设定';
    twInp.addEventListener('change', () => {
      bg.targetWeightKg = twInp.value ? Number(twInp.value) : null;
      if (bg.dietGoal) {
        bg.staleNeedsReeval = true;
        bg.dietGoal.needsReeval = true;
      }
      bg.previewPlan = null;
      app.render();
    });
    twWrap.append(twInp);

    const actSel = el('select', 'tideSelect');
    [['sedentary', '久坐少动'], ['light', '轻度活动（日常步行）'], ['moderate', '中等活动'], ['active', '高活动量']].forEach(([v, l]) => {
      const o = el('option', '', l);
      o.value = v;
      if (bg.activityLevel === v) o.selected = true;
      actSel.append(o);
    });
    actSel.addEventListener('change', () => { bg.activityLevel = actSel.value; });
    const actWrap = el('label', 'tideField');
    actWrap.append(el('span', '', '日常活动水平'), actSel);

    const expSel = el('select', 'tideSelect');
    [['beginner', '新手（< 6 个月）'], ['intermediate', '进阶（6 个月–2 年）'], ['advanced', '经验丰富']].forEach(([v, l]) => {
      const o = el('option', '', l);
      o.value = v;
      if (bg.experience === v) o.selected = true;
      expSel.append(o);
    });
    expSel.addEventListener('change', () => { bg.experience = expSel.value; });
    const expWrap = el('label', 'tideField');
    expWrap.append(el('span', '', '运动经验'), expSel);

    bgGrid.append(curWInfo, twWrap, actWrap, expWrap);

    const evalRes = calc ? calc.evaluateBodyGoal({
      goalType: bg.goalType || 'loss',
      currentWeightKg: latestW ? latestW.weight : null,
      currentWeightDate: latestW ? latestW.date : '',
      targetWeightKg: bg.targetWeightKg ?? null,
      desiredDurationDays: bg.desiredDurationDays ?? 49,
      desiredTargetDate: bg.desiredTargetDate || '',
      baseDate: todayKey,
      hasActiveRehabConstraint: hasActiveRxConstraint,
      maintainObserveDays: bg.maintainObserveDays ?? 28,
    }) : null;

    // 自由周期输入区（支持快捷 1/2/4/8/12 周、任意周数、任意天数如 3/5 天、或直接选定目标日期）
    const cycleBox = el('div', 'pfCard inset pfBodyCycleBox');
    cycleBox.id = 'pfBodyCycleBox';
    const cycleHead = el('div', 'pfDiffHead');
    cycleHead.append(
      el('strong', '', bg.goalType === 'maintain' ? '独立维持观察周期设置' : '期望达成周期与目标日期（自由设定）'),
      makeTag(bg.cycleMode === 'custom' ? '按我的目标周期' : 'AI 推荐节奏', bg.cycleMode === 'custom' ? 'accent' : ''),
    );
    cycleBox.append(cycleHead);

    const quickChipRow = el('div', 'tideChips');
    [1, 2, 4, 8, 12].forEach((wk) => {
      const targetDays = wk * 7;
      const isCur = bg.goalType === 'maintain'
        ? Number(bg.maintainObserveDays || 28) === targetDays
        : Number(bg.desiredDurationDays) === targetDays;
      const chip = button(`${wk} 周`, 'tideChip', () => {
        if (bg.goalType === 'maintain') {
          bg.maintainObserveDays = targetDays;
        } else {
          syncCycleFromDays(targetDays, 'weeks');
        }
        bg.cycleMode = 'custom';
        app.render();
      });
      chip.id = `pfBodyCycleChip_${wk}w`;
      chip.setAttribute('aria-pressed', String(isCur));
      quickChipRow.append(chip);
    });
    cycleBox.append(quickChipRow);

    const cycleInputs = el('div', 'pfGrid3');
    const weeksWrap = el('label', 'tideField');
    weeksWrap.append(el('span', '', bg.goalType === 'maintain' ? '观察周数（可小数）' : '期望周数（可任意有效数）'));
    const weeksInp = el('input', 'tideInput');
    weeksInp.type = 'number';
    weeksInp.min = '0.2';
    weeksInp.step = '0.5';
    weeksInp.id = 'pfBodyCycleWeeks';
    const activeDaysVal = bg.goalType === 'maintain' ? Number(bg.maintainObserveDays || 28) : Number(bg.desiredDurationDays || 49);
    weeksInp.value = Number((activeDaysVal / 7).toFixed(2)).toString();
    weeksInp.addEventListener('change', () => {
      const wVal = Number(weeksInp.value);
      if (!Number.isFinite(wVal) || wVal <= 0) return;
      const days = Math.max(1, Math.round(wVal * 7));
      if (bg.goalType === 'maintain') bg.maintainObserveDays = days;
      else syncCycleFromDays(days, 'weeks');
      bg.cycleMode = 'custom';
      app.render();
    });
    weeksWrap.append(weeksInp);

    const daysWrap = el('label', 'tideField');
    daysWrap.append(el('span', '', bg.goalType === 'maintain' ? '观察天数（天）' : '期望天数（支持如 3天 / 5天）'));
    const daysInp = el('input', 'tideInput');
    daysInp.type = 'number';
    daysInp.min = '1';
    daysInp.step = '1';
    daysInp.id = 'pfBodyCycleDays';
    daysInp.value = String(activeDaysVal);
    daysInp.addEventListener('change', () => {
      const dVal = Math.max(1, Math.round(Number(daysInp.value) || 1));
      if (bg.goalType === 'maintain') bg.maintainObserveDays = dVal;
      else syncCycleFromDays(dVal, 'days');
      bg.cycleMode = 'custom';
      app.render();
    });
    daysWrap.append(daysInp);

    const dateWrap = el('label', 'tideField');
    dateWrap.append(el('span', '', '期望达成日期'));
    const dateInp = el('input', 'tideInput');
    dateInp.type = 'date';
    dateInp.id = 'pfBodyCycleDate';
    dateInp.min = calc ? calc.addDays(todayKey, 1) : todayKey;
    dateInp.value = bg.goalType === 'maintain'
      ? (calc ? calc.addDays(todayKey, activeDaysVal) : '')
      : (bg.desiredTargetDate || (calc ? calc.addDays(todayKey, activeDaysVal) : ''));
    dateInp.addEventListener('change', () => {
      if (!dateInp.value || !calc) return;
      const diff = calc.diffDays(todayKey, dateInp.value);
      if (diff == null || diff < 1) {
        notify('目标日期需晚于当前日期');
        return;
      }
      if (bg.goalType === 'maintain') {
        bg.maintainObserveDays = diff;
      } else {
        bg.desiredDurationDays = diff;
        bg.desiredTargetDate = dateInp.value;
        bg.durationInputUnit = 'date';
        if (bg.dietGoal) {
          bg.staleNeedsReeval = true;
          bg.dietGoal.needsReeval = true;
        }
        bg.previewPlan = null;
      }
      bg.cycleMode = 'custom';
      app.render();
    });
    dateWrap.append(dateInp);

    cycleInputs.append(weeksWrap, daysWrap, dateWrap);
    cycleBox.append(cycleInputs);

    // 实时评估反馈（明确区分期望周期、目标变化速度、AI推荐周期、可行性）
    if (evalRes) {
      const evalBox = el('div', `pfDiffItem${evalRes.feasibility === 'conflict_rehab' || evalRes.feasibility === 'aggressive' ? ' conflict' : ''}`);
      evalBox.id = 'pfBodyCycleEval';
      const evalKv = el('div', 'pfKvGrid');
      const deltaStr = evalRes.weightDeltaKg == null
        ? '缺失体重数据（未推算）'
        : `${evalRes.weightDeltaKg > 0 ? '+' : ''}${evalRes.weightDeltaKg} kg`;
      const rateStr = evalRes.requiredWeeklyChangeKg == null
        ? '缺失（不编造）'
        : `${evalRes.requiredWeeklyChangeKg > 0 ? '+' : ''}${evalRes.requiredWeeklyChangeKg} kg/周`;
      const aiRecStr = evalRes.aiRecommendedDays == null
        ? '待体重齐全后评估'
        : `${evalRes.aiRecommendedDays} 天（约 ${evalRes.aiRecommendedWeeks} 周）`;
      const desiredStr = evalRes.desiredDurationDays != null
        ? `${evalRes.desiredDurationDays} 天（约 ${(evalRes.desiredDurationDays / 7).toFixed(1)} 周 · ${evalRes.desiredTargetDate || '—'}）`
        : '未设定';

      [
        ['用户期望周期', desiredStr],
        ['目标体重变化幅度', deltaStr],
        ['所需平均每周变化', rateStr],
        ['AI 推荐周期', aiRecStr],
      ].forEach(([k, v]) => {
        const c = el('div', 'pfKvCell');
        c.append(el('span', '', k), el('strong', '', v));
        evalKv.append(c);
      });

      const evalHead = el('div', 'pfDiffHead');
      const feasTone = evalRes.feasibility === 'conflict_rehab' ? 'danger' : evalRes.feasibility === 'aggressive' ? 'warn' : evalRes.feasibility === 'goal_reached' ? 'ok' : 'accent';
      evalHead.append(el('strong', '', `可行性评估：${evalRes.feasibilityLabel}`), makeTag(bg.cycleMode === 'custom' ? '自定义周期' : '推荐周期', feasTone));
      evalBox.append(evalHead, evalKv);
      (evalRes.reasons || []).forEach((r) => evalBox.append(el('small', 'secondary', `• ${r}`)));

      if (evalRes.status === 'goal_reached') {
        const reachActs = el('div', 'tideActions');
        const toMaintBtn = button('转为维持体重观察阶段', 'tideMiniBtn accent', () => {
          bg.goalType = 'maintain';
          bg.previewPlan = null;
          app.render();
          notify('已切换为维持体重阶段（其他训练目标保持继续）');
        });
        toMaintBtn.id = 'pfBodyGoalSwitchMaintainBtn';
        reachActs.append(toMaintBtn);
        evalBox.append(reachActs);
      }

      if (evalRes.alternatives?.length) {
        const altRow = el('div', 'tideActions');
        evalRes.alternatives.forEach((alt, idx) => {
          const altBtn = button(`改用${alt.label}`, 'tideMiniBtn', () => {
            syncCycleFromDays(alt.days, 'days');
            bg.cycleMode = 'custom';
            app.render();
            notify(`已采纳替代周期：${alt.days} 天`);
          });
          altBtn.id = `pfBodyAltBtn_${idx}`;
          altRow.append(altBtn);
        });
        evalBox.append(altRow);
      }
      cycleBox.append(evalBox);
    }

    const curDiet = bg.dietGoal
      ? `当前已应用营养目标：每日 ${bg.dietGoal.dailyCal} kcal（蛋白 ${bg.dietGoal.proteinGoal}g / 碳水 ${bg.dietGoal.carbGoal}g / 脂肪 ${bg.dietGoal.fatGoal}g · ${bg.dietGoal.source === 'user_custom_cycle' ? '按自定义周期' : 'AI 推荐节奏'}）`
      : '尚未应用饮食热量目标';
    const dietNote = el('p', 'note', curDiet);
    dietNote.id = 'pfBodyCurrentDietNote';

    const bodyNodes = [dirSeg, bgGrid, cycleBox, dietNote];
    if (bg.staleNeedsReeval && bg.dietGoal) {
      const staleCard = el('div', 'pfCard warn');
      staleCard.id = 'pfBodyStaleDietBanner';
      staleCard.append(
        el('strong', '', '目标体重或期望周期已修改 · 原营养方案需重新评估'),
        el('small', 'secondary', '当前尚未覆盖旧饮食目标；请重新生成预览并由您确认后才会应用新热量配置。'),
      );
      bodyNodes.push(staleCard);
    }

    const genActs = el('div', 'tideActions');
    const genCustomBtn = button('按我的目标周期生成方案', 'tideMiniBtn solid', () => {
      if (!latestW || !bg.targetWeightKg) {
        notify('需先具备当前有效体重与目标体重（不编造数据）');
        return;
      }
      bg.cycleMode = 'custom';
      bg.previewPlan = calc?.buildBodyPlanPreview?.({
        mode: 'custom',
        evalResult: evalRes,
        goalType: bg.goalType,
        currentWeightKg: latestW.weight,
        targetWeightKg: bg.targetWeightKg,
        activityLevel: bg.activityLevel,
        experience: bg.experience,
        hasActiveRehabConstraint: hasActiveRxConstraint,
        baseDate: todayKey,
      }) || null;
      app.render();
      notify('已按您的目标周期生成方案预览（尚未覆盖现有饮食目标）');
    });
    genCustomBtn.id = 'pfGenBodyCustomBtn';

    const genBtn = button('按 AI 推荐节奏生成方案（先预览，不直接覆盖）', 'tideMiniBtn accent', () => {
      if (!latestW || !bg.targetWeightKg) {
        notify('需先具备当前有效体重与目标体重（不编造数据）');
        return;
      }
      bg.cycleMode = 'recommended';
      bg.previewPlan = calc?.buildBodyPlanPreview?.({
        mode: 'recommended',
        evalResult: evalRes,
        goalType: bg.goalType,
        currentWeightKg: latestW.weight,
        targetWeightKg: bg.targetWeightKg,
        activityLevel: bg.activityLevel,
        experience: bg.experience,
        hasActiveRehabConstraint: hasActiveRxConstraint,
        baseDate: todayKey,
      }) || null;
      app.render();
      notify('已生成 AI 推荐节奏预览（尚未写入当前营养目标，请先审阅确认）');
    });
    genBtn.id = 'pfGenBodyPlanBtn';
    genActs.append(genCustomBtn, genBtn);
    bodyNodes.push(genActs);

    const previewList = bg.previewPlan?.options || (Array.isArray(bg.previewPlan) ? bg.previewPlan : []);
    if (previewList.length) {
      const pBox = el('div', 'pfCard warn');
      pBox.id = 'pfBodyPlanPreviewBox';
      const reqMeta = bg.previewPlan?.requestParams;
      pBox.append(
        el('strong', '', '体型方案预览（待用户确认 · 目标估算日期非保证达成日期）'),
        el('small', 'secondary', reqMeta
          ? `本次生成参数：${reqMeta.mode === 'custom' ? '自定义周期' : 'AI 推荐节奏'} · 期望 ${reqMeta.requestedDays ?? '—'} 天（${reqMeta.requestedTargetDate || '—'}）· 所需变化 ${reqMeta.requiredWeeklyChangeKg ?? '—'} kg/周`
          : '康复约束提示：右膝 R8 恢复期，严禁靠增加跳跃冲击来凑热量缺口，蛋白质优先满足组织修复。'),
      );
      previewList.forEach((opt, idx) => {
        const card = el('div', 'pfDiffItem');
        card.dataset.previewPace = opt.pace;
        const head = el('div', 'pfDiffHead');
        const daysLabel = opt.estDays != null ? `参考 ${opt.estDays} 天（约 ${opt.estWeeks} 周 · ${opt.targetDate || ''} · 非保证）` : `参考约 ${opt.estWeeks} 周（非保证）`;
        head.append(el('strong', '', `${opt.label} · ${opt.dailyCal} kcal/天`), makeTag(daysLabel, opt.feasibility === 'conflict_rehab' || opt.feasibility === 'aggressive' ? 'danger' : 'warn'));
        const sub = el('small', 'secondary', `目标变化速度 ${opt.weeklyChange} · 蛋白 ${opt.pro}g / 碳水 ${opt.carb}g / 脂肪 ${opt.fat}g${opt.note ? ` · ${opt.note}` : ''}`);
        const applyBtn = button('确认应用到饮食目标', 'tideMiniBtn solid', () => {
          bg.dietGoal = {
            goalType: bg.goalType,
            pace: opt.pace,
            source: opt.source || (bg.cycleMode === 'custom' ? 'user_custom_cycle' : 'ai_recommended'),
            desiredDurationDays: opt.estDays ?? bg.desiredDurationDays,
            targetDate: opt.targetDate || bg.desiredTargetDate,
            dailyCal: opt.dailyCal,
            proteinGoal: opt.pro,
            carbGoal: opt.carb,
            fatGoal: opt.fat,
            appliedAt: app.state.today,
            needsReeval: false,
          };
          bg.staleNeedsReeval = false;
          bg.previewPlan = null;
          app.render();
          notify(`已确认应用「${opt.label}」：${opt.dailyCal} kcal/天`);
        });
        applyBtn.id = `pfApplyBodyPlan_${idx}`;
        card.append(head, sub, applyBtn);
        pBox.append(card);
      });
      const closePreviewBtn = button('关闭预览（不修改现有目标）', 'tideMiniBtn', () => {
        bg.previewPlan = null;
        app.render();
      });
      closePreviewBtn.id = 'pfCloseBodyPreviewBtn';
      pBox.append(closePreviewBtn);
      bodyNodes.push(pBox);
    }

    host.append(makeCard('体型与营养目标方案', '营养方向、自定义周期与 AI 推荐互相独立，必须经用户确认才覆盖饮食目标', bodyNodes));

    return host;
  }

  function openGoalEditorSheet(app, existing) {
    const { el, button, sheet, notify } = app;
    const isNew = !existing;
    const g = existing ? app.F.DEEP_CLONE(existing) : {
      id: `goal-${Date.now()}`,
      domain: 'strength',
      label: '',
      enabled: true,
      paused: false,
      sessionMinutes: 30,
      weeklyFreq: 3,
      priority: app.state.health.trainingGoals.length + 1,
      stageTarget: '',
      constraints: '',
      source: 'user',
    };

    const form = el('div', 'tideForm');
    const nameInp = el('input', 'tideInput');
    nameInp.value = g.label;
    nameInp.placeholder = '如：核心与髋稳定强化';
    const domSel = el('select', 'tideSelect');
    [['rehab', '康复'], ['strength', '力量'], ['fatloss', '有氧减脂'], ['stretch', '柔韧放松']].forEach(([v, l]) => {
      const o = el('option', '', l);
      o.value = v;
      if (g.domain === v) o.selected = true;
      domSel.append(o);
    });
    const minInp = el('input', 'tideInput');
    minInp.type = 'number';
    minInp.value = g.sessionMinutes;
    const freqInp = el('input', 'tideInput');
    freqInp.type = 'number';
    freqInp.value = g.weeklyFreq;
    const prioInp = el('input', 'tideInput');
    prioInp.type = 'number';
    prioInp.min = 1;
    prioInp.max = 9;
    prioInp.value = g.priority;
    const stInp = el('input', 'tideInput');
    stInp.value = g.stageTarget;
    stInp.placeholder = '阶段性里程碑（可选）';
    const conInp = el('input', 'tideInput');
    conInp.value = g.constraints;
    conInp.placeholder = '约束条件（可选）';

    const wrap = (lbl, node) => {
      const f = el('label', 'tideField');
      f.append(el('span', '', lbl), node);
      return f;
    };
    const grid = el('div', 'pfGrid2');
    grid.append(wrap('目标类型', domSel), wrap('优先级 (1最高)', prioInp), wrap('单次时长 (分)', minInp), wrap('每周频率 (次)', freqInp));

    const btns = el('div', 'tideActions');
    if (!isNew) {
      btns.append(button('删除此目标', 'tideMiniBtn danger', () => {
        app.state.health.trainingGoals = app.state.health.trainingGoals.filter((x) => x.id !== g.id);
        sheet.dismiss('已删除训练目标');
        app.render();
      }));
    }
    btns.append(
      button('取消', 'tideMiniBtn', () => sheet.dismiss()),
      button('保存目标配置', 'tideMiniBtn solid', () => {
        if (!nameInp.value.trim()) { notify('请输入目标名称'); return; }
        g.label = nameInp.value.trim();
        g.domain = domSel.value;
        g.sessionMinutes = Math.max(5, Math.min(180, Number(minInp.value) || 30));
        g.weeklyFreq = Math.max(1, Math.min(14, Number(freqInp.value) || 3));
        g.priority = Math.max(1, Math.min(9, Number(prioInp.value) || 1));
        g.stageTarget = stInp.value.trim();
        g.constraints = conInp.value.trim();
        const list = app.state.health.trainingGoals;
        const idx = list.findIndex((x) => x.id === g.id);
        if (idx >= 0) list[idx] = g;
        else list.push(g);
        sheet.dismiss('已保存目标独立预算');
        app.render();
      }),
    );

    form.append(wrap('目标名称', nameInp), grid, wrap('阶段目标', stInp), wrap('限制与偏好', conInp), btns);
    sheet.present(isNew ? '新增训练目标' : `编辑目标：${g.label}`, form);
  }

  window.ProfileHealth = { renderProfile, renderGoals };
})();
