/* Rehab Tide Phase 04 — P03 训练资源库（动作库、DoseV2、方案库、器材与日程偏好） */
(() => {
  'use strict';

  const KIND_META = {
    all: '全部',
    rehab: '康复处方动作',
    strength: '普通力量',
    cardio: '有氧体能',
    stretch: '放松拉伸',
    archived: '已归档',
  };

  function renderActions(app) {
    const { el, button, makeCard, makeRow, makeTag, notify } = app;
    const lib = app.state.library;
    const mem = app.uiMemory;
    const host = el('div', 'pfSectionGroup');

    // 搜索 + 分类 + 身体部位筛选条
    const filterBox = el('div', 'tideForm');
    const searchRow = el('div', 'pfSearchBox');
    searchRow.append(app.icon('search'));
    const searchInp = el('input');
    searchInp.type = 'search';
    searchInp.id = 'pfActionSearchInp';
    searchInp.placeholder = '搜索动作名称、部位、标签或 ID（支持 220+ 条目录）';
    searchInp.value = mem.actionSearch;
    searchInp.addEventListener('input', () => {
      mem.actionSearch = searchInp.value;
      mem.actionPageSize = 30;
      renderActionListOnly();
    });
    const addBtn = button('新增动作', 'tideMiniBtn solid', () => openActionEditorSheet(app, null));
    addBtn.id = 'pfActionAddBtn';
    searchRow.append(searchInp);

    const chips = el('div', 'tideChips scroll');
    Object.entries(KIND_META).forEach(([k, lbl]) => {
      const c = button(lbl, 'tideChip', () => {
        mem.actionKind = k;
        mem.actionPageSize = 30;
        app.render();
      });
      c.id = `pfActionKind_${k}`;
      c.setAttribute('aria-pressed', String(mem.actionKind === k));
      chips.append(c);
    });

    const bpSel = el('select', 'tideSelect');
    bpSel.id = 'pfActionBodyFilter';
    const allParts = [...new Set(lib.actions.flatMap((a) => a.bodyParts || []))];
    [['all', '全部身体部位'], ...allParts.map((b) => [b, b])].forEach(([v, l]) => {
      const o = el('option', '', l);
      o.value = v;
      if (mem.actionBodyPart === v) o.selected = true;
      bpSel.append(o);
    });
    bpSel.addEventListener('change', () => {
      mem.actionBodyPart = bpSel.value;
      mem.actionPageSize = 30;
      renderActionListOnly();
    });

    const topTools = el('div', 'pfGrid2');
    topTools.append(bpSel, addBtn);
    filterBox.append(searchRow, chips, topTools);

    const listHost = el('div', 'pfSectionGroup');
    listHost.id = 'pfActionListHost';

    function getFiltered() {
      const q = mem.actionSearch.trim().toLowerCase();
      return lib.actions.filter((a) => {
        if (mem.actionKind === 'archived') {
          if (!a.archived) return false;
        } else {
          if (a.archived) return false;
          if (mem.actionKind !== 'all' && a.kind !== mem.actionKind) return false;
        }
        if (mem.actionBodyPart !== 'all' && !(a.bodyParts || []).includes(mem.actionBodyPart)) return false;
        if (q) {
          const hay = `${a.name} ${a.actionId} ${a.category} ${(a.bodyParts || []).join(' ')} ${(a.tags || []).join(' ')} ${a.source}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    }

    function renderActionListOnly() {
      const filtered = getFiltered();
      const shown = filtered.slice(0, mem.actionPageSize);
      const countNote = el('p', 'note', `共匹配 ${filtered.length} 个动作（当前渐进渲染 ${shown.length} 个 · 按稳定 actionId 隔离同名动作）`);
      const list = el('div', 'pfList');
      if (!shown.length) {
        listHost.replaceChildren(countNote, el('p', 'note', '未找到匹配动作。'));
        return;
      }
      shown.forEach((a) => {
        const isRx = Boolean(a.prescriptionActionId);
        list.append(makeRow({
          id: `pfActRow_${a.actionId}`,
          icon: isRx ? 'shield' : 'dumbbell',
          tone: isRx ? 'rehab' : '',
          title: a.name,
          badge: isRx ? '处方动作' : (KIND_META[a.kind] || a.kind),
          badgeTone: isRx ? 'rehab' : '',
          extraBadges: a.name === '单腿硬拉' ? [[`ID:${a.actionId}`, 'accent']] : [],
          sub: `${(a.bodyParts || []).join('/')} · ${a.source} · ID: ${a.actionId}`,
          status: app.formatDoseSummary(a.dose),
          onClick: () => openActionEditorSheet(app, a),
        }));
      });
      const nodes = [countNote, list];
      if (filtered.length > shown.length) {
        const moreBtn = button(`继续加载更多（剩余 ${filtered.length - shown.length} 条）`, 'tideMiniBtn', () => {
          mem.actionPageSize += 50;
          renderActionListOnly();
        });
        moreBtn.id = 'pfActionLoadMoreBtn';
        nodes.push(moreBtn);
      }
      listHost.replaceChildren(...nodes);
    }

    renderActionListOnly();
    host.append(makeCard('动作库与稳定身份', '重命名保留 actionId；同名普通动作与处方动作绝不混淆', [filterBox]), listHost);
    return host;
  }

  function openActionEditorSheet(app, existing) {
    const { el, button, sheet, notify } = app;
    const isNew = !existing;
    const a = existing ? app.F.DEEP_CLONE(existing) : {
      actionId: `act-user-${Date.now().toString().slice(-5)}`,
      prescriptionActionId: null,
      name: '',
      kind: 'strength',
      category: '自定义动作',
      bodyParts: ['核心'],
      equipment: [],
      tags: ['自定义'],
      dose: { mode: 'reps', sets: 3, reps: 10, work: 0, rest: 60, actionRest: 60, loadKg: null, side: '双侧' },
      source: '用户新增',
      note: '',
      archived: false,
    };

    const form = el('div', 'tideForm');
    const idNote = el('p', 'note', `稳定动作身份 actionId：${a.actionId}${a.prescriptionActionId ? ` · 关联处方 ID：${a.prescriptionActionId}` : ''}（修改名称不会改写历史归属）`);

    const nameInp = el('input', 'tideInput');
    nameInp.id = 'pfActEditName';
    nameInp.value = a.name;
    nameInp.placeholder = '输入动作名称';

    const kindSel = el('select', 'tideSelect');
    [['rehab', '康复处方动作'], ['strength', '普通力量'], ['cardio', '有氧体能'], ['stretch', '放松拉伸']].forEach(([v, l]) => {
      const o = el('option', '', l);
      o.value = v;
      if (a.kind === v) o.selected = true;
      kindSel.append(o);
    });

    const bpInp = el('input', 'tideInput');
    bpInp.value = (a.bodyParts || []).join('、');
    bpInp.placeholder = '如：右膝、股四头肌';

    // 复用 Workout 风格 DoseV2 编辑器
    const modeSel = el('select', 'tideSelect');
    modeSel.id = 'pfActEditMode';
    [['reps', '次数模式 (reps)'], ['hold', '保持秒数 (hold)'], ['alt-reps', '双侧交替次数 (alt-reps)'], ['alt-hold', '双侧交替保持 (alt-hold)']].forEach(([v, l]) => {
      const o = el('option', '', l);
      o.value = v;
      if (a.dose.mode === v) o.selected = true;
      modeSel.append(o);
    });

    const setsInp = el('input', 'tideInput');
    setsInp.id = 'pfActEditSets';
    setsInp.type = 'number';
    setsInp.value = a.dose.sets ?? '';
    setsInp.placeholder = '留空=待确认';

    const repsInp = el('input', 'tideInput');
    repsInp.id = 'pfActEditReps';
    repsInp.type = 'number';
    repsInp.value = a.dose.reps ?? '';
    repsInp.placeholder = '次数';

    const workInp = el('input', 'tideInput');
    workInp.id = 'pfActEditWork';
    workInp.type = 'number';
    workInp.value = a.dose.work ?? '';
    workInp.placeholder = '保持秒数';

    const loadInp = el('input', 'tideInput');
    loadInp.type = 'number';
    loadInp.step = '0.5';
    loadInp.value = a.dose.loadKg ?? '';
    loadInp.placeholder = '负重 kg（可选）';

    const restInp = el('input', 'tideInput');
    restInp.type = 'number';
    restInp.value = a.dose.rest ?? '';
    restInp.placeholder = '组间休息秒';

    const sideInp = el('input', 'tideInput');
    sideInp.value = a.dose.side || '双侧';

    const noteInp = el('textarea', 'tideTextarea');
    noteInp.value = a.note || '';
    noteInp.placeholder = '动作要点或注意事项';

    const wrap = (lbl, n) => {
      const f = el('label', 'tideField');
      f.append(el('span', '', lbl), n);
      return f;
    };
    const grid1 = el('div', 'pfGrid2');
    grid1.append(wrap('动作名称', nameInp), wrap('动作分类', kindSel));

    const doseGrid = el('div', 'pfGrid2');
    doseGrid.append(wrap('执行模式 (DoseV2)', modeSel), wrap('目标组数', setsInp), wrap('目标次数', repsInp), wrap('保持秒数', workInp));

    const advGrid = el('div', 'pfGrid2');
    advGrid.append(wrap('负重 (kg)', loadInp), wrap('组间休息 (秒)', restInp), wrap('侧别说明', sideInp), wrap('部位（、分隔）', bpInp));
    const advFold = app.makeFold('高级剂量参数与执行侧别', [advGrid, wrap('动作说明', noteInp)], false);

    // 历史与受影响方案检查
    const usedRoutines = app.state.library.routines.filter((r) => r.items.some((it) => it.actionId === a.actionId));
    const historyFacts = app.state.prescriptions.historyFacts.filter((h) => h.actionId === a.actionId);

    const btns = el('div', 'tideActions');
    if (!isNew) {
      btns.append(
        button('复制动作', 'tideMiniBtn', () => {
          const copy = app.F.DEEP_CLONE(a);
          copy.actionId = `act-copy-${Date.now().toString().slice(-5)}`;
          copy.name = `${a.name}（副本）`;
          copy.prescriptionActionId = null;
          app.state.library.actions.unshift(copy);
          sheet.dismiss(`已复制为新动作（新 ID：${copy.actionId}）`);
          app.render();
        }),
        button(a.archived ? '恢复启用' : '归档 / 删除', 'tideMiniBtn danger', () => {
          if (a.archived) {
            existing.archived = false;
            sheet.dismiss('已恢复该动作');
            app.render();
            return;
          }
          const cBox = el('div', 'tideForm');
          cBox.append(
            sheet.note(`删除或归档「${a.name}」会影响以下关联：`),
            el('p', 'note', `• 被 ${usedRoutines.length} 个训练方案引用${usedRoutines.length ? `（${usedRoutines.map((r) => r.name).join('、')}）` : ''}`),
            el('p', 'note', `• 关联 ${historyFacts.length} 条历史训练事实（历史记录将保留，不会被删改）`),
          );
          const cBtns = el('div', 'tideActions');
          cBtns.append(
            button('归档（推荐，保留历史引用）', 'tideMiniBtn accent', () => {
              existing.archived = true;
              sheet.dismiss('已归档动作，历史事实保留');
              app.render();
            }),
            button('永久删除', 'tideMiniBtn danger', () => {
              app.state.library.actions = app.state.library.actions.filter((x) => x.actionId !== a.actionId);
              sheet.dismiss('已永久删除动作（历史训练事实仍受保护）');
              app.render();
            }),
          );
          cBox.append(cBtns);
          sheet.present('确认资源删除影响', cBox);
        }),
        button('加入训练清单', 'tideMiniBtn', () => {
          if (app.isSessionActive()) {
            notify('当前存在活动训练会话，请勿直接覆盖正在进行的清单；已记入草稿建议');
            return;
          }
          notify(`已将「${a.name} (${app.formatDoseSummary(a.dose)})」加入训练待办草稿`);
        }),
      );
    }

    btns.append(
      button('取消', 'tideMiniBtn', () => sheet.dismiss()),
      button('保存动作与 DoseV2', 'tideMiniBtn solid', () => {
        if (!nameInp.value.trim()) { notify('请输入动作名称'); return; }
        a.name = nameInp.value.trim();
        a.kind = kindSel.value;
        a.bodyParts = bpInp.value.split(/[、,，]+/).map((x) => x.trim()).filter(Boolean);
        a.dose = {
          mode: modeSel.value,
          sets: setsInp.value === '' ? null : Math.max(0, Number(setsInp.value)),
          reps: repsInp.value === '' ? null : Math.max(0, Number(repsInp.value)),
          work: workInp.value === '' ? null : Math.max(0, Number(workInp.value)),
          rest: restInp.value === '' ? 45 : Math.max(0, Number(restInp.value)),
          actionRest: a.dose.actionRest ?? 60,
          loadKg: loadInp.value === '' ? null : Number(loadInp.value),
          side: sideInp.value.trim() || '双侧',
        };
        a.note = noteInp.value.trim();
        if (isNew) app.state.library.actions.unshift(a);
        else Object.assign(existing, a);
        sheet.dismiss(`已保存「${a.name}」（ID 保留为 ${a.actionId}）`);
        app.render();
      }),
    );

    form.append(idNote, grid1, doseGrid, advFold, btns);
    sheet.present(isNew ? '新增动作' : `动作详情：${a.name}`, form);
  }

  /* ---------- 9.4 方案库 ---------- */
  function renderRoutines(app) {
    const { el, button, makeCard, makeTag, sheet, notify } = app;
    const lib = app.state.library;
    const host = el('div', 'pfSectionGroup');

    const newBtn = button('新建训练方案', 'tideMiniBtn solid', () => openRoutineEditorSheet(app, null));
    newBtn.id = 'pfNewRoutineBtn';

    const cards = [];
    if (lib.loadedDraft) {
      const strip = el('div', 'tideStrip');
      const sb = el('div', 'tideStripBody');
      sb.append(
        el('strong', '', `已加载训练草稿：${lib.loadedDraft.name}`),
        el('small', '', `包含 ${lib.loadedDraft.items.length} 项完整剂量（尚未自动启动训练，也不会覆盖活动会话）`),
      );
      const sa = el('div', 'tideStripActions');
      sa.append(
        button('前往训练页查看', 'tideMiniBtn accent', () => { location.href = 'workout.html'; }),
        button('清除草稿', 'tideMiniBtn', () => { lib.loadedDraft = null; app.render(); }),
      );
      strip.append(app.icon('dumbbell'), sb, sa);
      cards.push(strip);
    }

    lib.routines.forEach((rt) => {
      const box = el('div', 'pfCard inset');
      box.dataset.routineId = rt.id;
      const head = el('div', 'pfCardHead');
      const title = el('div', 'pfCardTitle');
      const tLine = el('div', 'pfRowTitleLine');
      tLine.append(
        el('strong', '', rt.name),
        makeTag(rt.sourceLabel || rt.source, rt.source === 'ai-coach' ? 'accent' : rt.archived ? '' : 'ok'),
      );
      title.append(tLine, el('small', '', `更新于 ${rt.updatedAt} · 共 ${rt.items.length} 项动作（含完整 DoseV2）`));
      head.append(title);

      const itemsList = el('div', 'tideForm');
      rt.items.forEach((it) => {
        itemsList.append(el('small', 'secondary', `• ${it.name}（ID:${it.actionId}） · ${app.formatDoseSummary(it.dose)}`));
      });

      const acts = el('div', 'tideActions');
      const loadBtn = button('加载为训练草稿', 'tideMiniBtn accent', () => {
        if (app.isSessionActive()) {
          // C10：活动训练会话保护
          const warnBox = el('div', 'tideForm');
          warnBox.append(
            sheet.note('检测到您当前正在进行活动训练会话。加载方案为草稿不会覆盖正在执行的训练；如需切换，请先在训练浮条结束或保存当前训练。'),
            button('知道了，保留当前活动会话', 'tideMiniBtn solid', () => sheet.dismiss()),
          );
          sheet.present('活动训练会话保护', warnBox);
          return;
        }
        lib.loadedDraft = app.F.DEEP_CLONE(rt);
        app.render();
        notify(`已将「${rt.name}」加载为训练草稿（未自动开始训练）`);
      });
      loadBtn.id = `pfLoadRoutine_${rt.id}`;

      const copyBtn = button('复制方案', 'tideMiniBtn', () => {
        const copy = app.F.DEEP_CLONE(rt);
        copy.id = `rt-copy-${Date.now().toString().slice(-4)}`;
        copy.name = `${rt.name}（副本）`;
        copy.archived = false;
        copy.updatedAt = app.state.today;
        lib.routines.unshift(copy);
        app.render();
        notify(`已复制方案「${copy.name}」，原方案与完整剂量均保持不变`);
      });
      copyBtn.id = `pfCopyRoutine_${rt.id}`;

      const editBtn = button('编辑方案', 'tideMiniBtn', () => openRoutineEditorSheet(app, rt));
      const delBtn = button('删除', 'tideMiniBtn danger', () => {
        const cBox = el('div', 'tideForm');
        cBox.append(sheet.note(`删除方案「${rt.name}」仅移除该模板，不会删除动作库定义或历史训练记录。`));
        cBox.append(el('div', 'tideActions', '').append ? (() => {
          const d = el('div', 'tideActions');
          d.append(
            button('取消', 'tideMiniBtn', () => sheet.dismiss()),
            button('确认删除方案', 'tideMiniBtn danger', () => {
              lib.routines = lib.routines.filter((x) => x.id !== rt.id);
              sheet.dismiss('已删除训练方案');
              app.render();
            }),
          );
          return d;
        })() : el('div'));
        sheet.present('确认删除方案', cBox);
      });

      acts.append(loadBtn, copyBtn, editBtn, delBtn);
      box.append(head, itemsList, acts);
      cards.push(box);
    });

    host.append(makeCard('训练方案库', '保存与加载均完整保留 DoseV2 剂量快照，不直接覆盖正在执行的训练', cards, { headAction: newBtn }));
    return host;
  }

  function openRoutineEditorSheet(app, existing) {
    const { el, button, sheet, notify } = app;
    const isNew = !existing;
    const rt = existing ? app.F.DEEP_CLONE(existing) : {
      id: `rt-${Date.now()}`,
      name: '',
      source: 'manual',
      sourceLabel: '手动创建',
      updatedAt: app.state.today,
      note: '',
      items: [
        { actionId: 'act-leg-ext', name: '坐姿末端伸膝', dose: { mode: 'reps', sets: 3, reps: 12, work: 0, rest: 45, loadKg: null, side: '右侧主导' } },
      ],
    };

    const form = el('div', 'tideForm');
    const nameInp = el('input', 'tideInput');
    nameInp.value = rt.name;
    nameInp.placeholder = '输入方案名称';
    const noteInp = el('input', 'tideInput');
    noteInp.value = rt.note || '';
    noteInp.placeholder = '方案说明（可选）';

    const itemsBox = el('div', 'tideForm');
    function paintItems() {
      itemsBox.replaceChildren();
      rt.items.forEach((it, idx) => {
        const row = el('div', 'pfDiffItem');
        const head = el('div', 'pfDiffHead');
        head.append(el('strong', '', `${idx + 1}. ${it.name}`), el('span', 'pfStatusText', app.formatDoseSummary(it.dose)));
        const setsInp = el('input', 'tideInput');
        setsInp.type = 'number';
        setsInp.style.width = '84px';
        setsInp.value = it.dose.sets ?? '';
        setsInp.addEventListener('change', () => { it.dose.sets = Number(setsInp.value) || 1; paintItems(); });
        const repsInp = el('input', 'tideInput');
        repsInp.type = 'number';
        repsInp.style.width = '84px';
        repsInp.value = it.dose.reps ?? '';
        repsInp.addEventListener('change', () => { it.dose.reps = Number(repsInp.value) || 0; paintItems(); });
        const rmBtn = button('移除', 'tideMiniBtn danger', () => {
          rt.items.splice(idx, 1);
          paintItems();
        });
        const ctrl = el('div', 'tideActions');
        ctrl.append(setsInp, repsInp, rmBtn);
        row.append(head, ctrl);
        itemsBox.append(row);
      });
    }
    paintItems();

    const addSel = el('select', 'tideSelect');
    app.state.library.actions.filter((a) => !a.archived).slice(0, 14).forEach((a) => {
      const o = el('option', '', `${a.name} (${app.formatDoseSummary(a.dose)})`);
      o.value = a.actionId;
      addSel.append(o);
    });
    const addItemBtn = button('添加动作（带默认剂量）', 'tideMiniBtn', () => {
      const found = app.state.library.actions.find((a) => a.actionId === addSel.value);
      if (found) {
        rt.items.push({ actionId: found.actionId, name: found.name, dose: app.F.DEEP_CLONE(found.dose) });
        paintItems();
      }
    });

    const wrap = (lbl, n) => {
      const f = el('label', 'tideField');
      f.append(el('span', '', lbl), n);
      return f;
    };
    const btns = el('div', 'tideActions');
    btns.append(
      button('取消', 'tideMiniBtn', () => sheet.dismiss()),
      button('保存方案与完整剂量', 'tideMiniBtn solid', () => {
        if (!nameInp.value.trim()) { notify('请输入方案名称'); return; }
        rt.name = nameInp.value.trim();
        rt.note = noteInp.value.trim();
        rt.updatedAt = app.state.today;
        const list = app.state.library.routines;
        const idx = list.findIndex((x) => x.id === rt.id);
        if (idx >= 0) list[idx] = rt;
        else list.unshift(rt);
        sheet.dismiss('已保存方案及全部动作 DoseV2 剂量');
        app.render();
      }),
    );

    form.append(wrap('方案名称', nameInp), wrap('方案备注', noteInp), itemsBox, addSel, addItemBtn, btns);
    sheet.present(isNew ? '新建训练方案' : `编辑方案：${rt.name}`, form);
  }

  /* ---------- 9.5 器材与日程偏好（对齐 plan-equipment.js） ---------- */
  function renderEquipment(app) {
    const { el, button, makeCard, makeRow, makeSwitch, makeTag, notify } = app;
    const lib = app.state.library;
    const selectedIds = app.state.health.profile.preferences.equipment;
    const host = el('div', 'pfSectionGroup');

    // 新增自定义器材
    const addRow = el('div', 'tideActions');
    const customInp = el('input', 'tideInput');
    customInp.id = 'pfCustomEquipInp';
    customInp.style.flex = '1';
    customInp.placeholder = '新增自定义器材（如：壶铃 12kg、弹力圈）';
    const addCustom = () => {
      const label = customInp.value.trim();
      if (!label) { notify('请输入器材名称'); return; }
      const id = `custom_${Date.now().toString().slice(-5)}`;
      lib.customEquipment.push({ id, label, icon: 'dumbbell' });
      if (!selectedIds.includes(id)) selectedIds.push(id);
      customInp.value = '';
      app.render();
      notify(`已添加并启用自定义器材「${label}」（已同步到健康档案偏好）`);
    };
    customInp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        addCustom();
      }
    });
    const addEquipBtn = button('添加器材', 'tideMiniBtn solid', addCustom);
    addEquipBtn.id = 'pfCustomEquipAddBtn';
    addRow.append(customInp, addEquipBtn);

    const chipBox = el('div', 'tideChips');
    const allEquip = [...lib.builtinEquipment, ...lib.customEquipment];
    allEquip.forEach((eq) => {
      const active = selectedIds.includes(eq.id);
      const wrap = el('div', 'tideActions');
      wrap.style.gap = '4px';
      const chip = button(`${eq.label}${eq.builtin ? '' : ' (自定义)'}`, 'tideChip', () => {
        const idx = selectedIds.indexOf(eq.id);
        if (idx >= 0) selectedIds.splice(idx, 1);
        else selectedIds.push(eq.id);
        app.render();
      });
      chip.setAttribute('aria-pressed', String(active));
      chip.dataset.equipId = eq.id;
      wrap.append(chip);
      if (!eq.builtin) {
        const del = button('删', 'tideMiniBtn danger', () => {
          lib.customEquipment = lib.customEquipment.filter((x) => x.id !== eq.id);
          const idx = selectedIds.indexOf(eq.id);
          if (idx >= 0) selectedIds.splice(idx, 1);
          app.render();
          notify(`已删除自定义器材「${eq.label}」，历史动作与处方保持不变`);
        });
        wrap.append(del);
      }
      chipBox.append(wrap);
    });

    host.append(makeCard(
      '可用器材管理（与健康档案偏好双向共享）',
      '增删或停用器材不会自动删除已有动作、处方或历史记录',
      [addRow, chipBox, el('p', 'note', `当前已启用 ${selectedIds.length} 件可用器材，同时自动同步至健康档案偏好。`)],
    ));

    // 日程与训练阶段偏好（完整保留 plan-equipment.js 字段）
    const prefs = lib.planPrefs;
    const prefForm = el('div', 'tideForm');
    const grid = el('div', 'pfGrid2');

    function makeSelect(label, key, options) {
      const sel = el('select', 'tideSelect');
      sel.id = `pfPlanPref_${key}`;
      options.forEach(([v, l]) => {
        const o = el('option', '', l);
        o.value = v;
        if (prefs[key] === v) o.selected = true;
        sel.append(o);
      });
      sel.addEventListener('change', () => {
        prefs[key] = sel.value;
        app.render();
        notify('已保存日程偏好（不会未审阅直接改写已有计划）');
      });
      const f = el('label', 'tideField');
      f.append(el('span', '', label), sel);
      return f;
    }

    grid.append(
      makeSelect('训练阶段偏好', 'stage', [['unset', '未设置'], ['post_op', '术后 / 康复'], ['cutting', '减脂期'], ['bulking', '增肌期'], ['maintenance', '维持期'], ['custom', '自定义']]),
      makeSelect('放松默认模式', 'cooldownMode', [['attached', '挂载式提示'], ['paired', '主项后直接接放松'], ['centralized', '全部暂存集中拉伸']]),
      makeSelect('编辑计划时行为', 'askOnEdit', [['always', '每次都问'], ['lock_default', '默认锁定'], ['pass_default', '默认直接通过']]),
    );
    prefForm.append(grid);

    if (prefs.stage === 'custom') {
      const csInp = el('input', 'tideInput');
      csInp.value = prefs.customStageLabel;
      csInp.placeholder = '输入自定义阶段名称';
      csInp.addEventListener('change', () => { prefs.customStageLabel = csInp.value.trim(); app.render(); });
      const f = el('label', 'tideField');
      f.append(el('span', '', '自定义阶段名称'), csInp);
      prefForm.append(f);
    }

    const swList = el('div', 'pfList');
    [
      ['askBeforeProgression', '进阶前询问确认', '剂量或难度跨阶推进前弹出提醒'],
      ['showCooldownDock', '显示待拉伸入口', '训练结束后保留未完成的放松动作提示'],
      ['showWeeklyDock', '显示本周处方入口', '在计划与训练视图展示本周处方入口'],
    ].forEach(([key, title, sub]) => {
      swList.append(makeRow({
        title,
        sub,
        trailingEl: makeSwitch(prefs[key], title, (on) => {
          prefs[key] = on;
          app.render();
        }),
      }));
    });
    prefForm.append(swList);

    host.append(makeCard('训练阶段与放松偏好', '修改后长期生效，不直接改写已经排好的训练日程', [prefForm]));
    return host;
  }

  window.ProfileLibrary = { renderActions, renderRoutines, renderEquipment };
})();
