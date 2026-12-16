/* Rehab Tide Phase 04 — P05 Appearance 完整主题中心、独立命名主题与训练语音/偏好 */
(() => {
  'use strict';

  const ROLE_KEYS = ['canvas', 'paper', 'inlay', 'ink', 'seed', 'companion'];
  let draftState = null;

  function ensureDraft() {
    if (!draftState) {
      const saved = window.TideStyle.getSavedState();
      const info = window.TideStyle.getActiveThemeInfo?.();
      draftState = {
        cfg: JSON.parse(JSON.stringify(saved.cfg)),
        mode: saved.mode,
        library: JSON.parse(JSON.stringify(saved.library || {})),
        activeCustomId: saved.activeCustomId || null,
        activeCustomName: info?.kind === 'custom' ? info.name : '',
      };
    }
    return draftState;
  }

  function clearDraftAndRestore(app) {
    draftState = null;
    window.TideStyle.cancelPreview();
    app.clearDirty();
  }

  function isDraftDirty() {
    if (!draftState) return false;
    const saved = window.TideStyle.getSavedState();
    return JSON.stringify(draftState.cfg) !== JSON.stringify(saved.cfg)
      || draftState.mode !== saved.mode
      || (draftState.activeCustomId || null) !== (saved.activeCustomId || null);
  }

  function renderAppearance(app) {
    const { el, button, makeCard, makeTag, makeFold, sheet, notify } = app;
    const TS = window.TideStyle;
    const PAL = window.RehabPalette;
    const d = ensureDraft();
    const isDarkNow = d.mode === 'auto'
      ? matchMedia('(prefers-color-scheme:dark)').matches
      : d.mode === 'dark';

    const displayName = () => {
      if (!d.activeCustomId) return d.cfg.name;
      const found = TS.getCustomThemes().find((x) => x.id === d.activeCustomId);
      return found ? `自定义 · ${found.name}` : (d.activeCustomName || d.cfg.name);
    };

    function applyPreview(nextCfg = d.cfg, nextMode = d.mode, customOpts = {}) {
      const nextCustomId = customOpts.customId !== undefined ? customOpts.customId : d.activeCustomId;
      d.activeCustomId = nextCustomId || null;
      d.activeCustomName = customOpts.customName !== undefined
        ? customOpts.customName
        : (d.activeCustomId ? (TS.getCustomThemes().find((x) => x.id === d.activeCustomId)?.name || d.activeCustomName) : '');
      d.cfg = TS.clean(nextCfg);
      d.mode = nextMode;
      if (!d.activeCustomId) {
        d.library[d.cfg.id] = JSON.parse(JSON.stringify(d.cfg));
      }
      TS.preview(d.cfg, d.mode, { customId: d.activeCustomId });
      if (isDraftDirty()) {
        app.markDirty(
          'appearance',
          `主题预览中（${displayName()} · 尚未保存，取消将恢复原配置）`,
          () => {
            TS.commit(d.cfg, d.mode, { customId: d.activeCustomId });
            draftState = null;
            app.render();
            return true;
          },
          () => {
            clearDraftAndRestore(app);
            app.render();
          },
          { silentBar: true },
        );
      } else {
        app.clearDirty();
      }
      app.render();
    }

    const host = el('div', 'pfSectionGroup');

    // 事务预览状态提示条
    const dirty = isDraftDirty();
    const activeInfo = TS.getActiveThemeInfo?.();
    const txCard = el('div', `pfCard ${dirty ? 'warn' : 'inset'}`);
    const txHead = el('div', 'pfCardHead');
    const txTitle = el('div', 'pfCardTitle');
    const titleLabel = d.activeCustomId
      ? (dirty ? `正在预览自定义主题：${displayName()}（未保存）` : `当前启用自定义主题：${displayName()}（基于 ${d.cfg.name}）`)
      : (dirty ? `正在预览预设：${d.cfg.name}（未保存）` : `当前启用预设：${activeInfo?.name || d.cfg.name}`);
    txTitle.append(
      el('strong', '', titleLabel),
      el('small', '', dirty
        ? '当前画面变化仅作实时预览，尚未写入持久化配置。取消可无损恢复原主题。'
        : '所有变更均通过预览草稿隔离，支持 6 套预设与自定义命名主题相互独立保存。'),
    );
    const txBtns = el('div', 'tideActions');
    if (dirty) {
      const cancelBtn = button('取消预览并还原', 'tideMiniBtn', () => {
        clearDraftAndRestore(app);
        app.render();
        notify('已取消主题预览，完整恢复已保存配色');
      });
      cancelBtn.id = 'pfThemeCancelBtn';
      const saveBtn = button('保存主题', 'tideMiniBtn solid', () => {
        TS.commit(d.cfg, d.mode, { customId: d.activeCustomId });
        const savedLabel = displayName();
        draftState = null;
        app.clearDirty();
        app.render();
        notify(`已保存主题「${savedLabel}」`);
      });
      saveBtn.id = 'pfThemeSaveBtn';
      txBtns.append(cancelBtn, saveBtn);
    } else {
      const popBtn = button('打开全局调色悬浮窗', 'tideMiniBtn accent', () => TS.open());
      popBtn.id = 'pfThemeOpenDialogBtn';
      txBtns.append(popBtn);
    }
    txHead.append(txTitle, txBtns);
    txCard.append(txHead);
    host.append(txCard);

    // 15.1 明暗模式 & 6 套预设切换
    const modeSeg = el('div', 'pfSeg');
    [['light', '浅色模式'], ['dark', '深色模式'], ['auto', '跟随系统']].forEach(([mKey, mLbl]) => {
      const b = button(mLbl, '', () => applyPreview(d.cfg, mKey));
      b.id = `pfThemeMode_${mKey}`;
      b.setAttribute('aria-pressed', String(d.mode === mKey));
      modeSeg.append(b);
    });

    const swatches = el('div', 'pfSwatches');
    Object.entries(PAL.presets).forEach(([id, presetCfg]) => {
      const targetCfg = d.library[id] || TS.getSavedState().library?.[id] || TS.preset(id);
      const colors = PAL.groups(targetCfg, isDarkNow);
      const sw = button('', 'pfSwatch', () => {
        applyPreview(JSON.parse(JSON.stringify(targetCfg)), d.mode, { customId: null, customName: '' });
      });
      sw.id = `pfThemePreset_${id}`;
      sw.setAttribute('aria-pressed', String(!d.activeCustomId && d.cfg.id === id));
      const stripes = el('i', 'pfStripes');
      ROLE_KEYS.forEach((rk) => {
        const b = el('b');
        b.style.background = colors[rk];
        stripes.append(b);
      });
      sw.append(stripes, el('span', '', presetCfg.name));
      swatches.append(sw);
    });

    host.append(makeCard('主题预设与明暗模式', '切换预设时保留各自曾经保存的个性化覆盖；浅/深模式各自独立调色', [modeSeg, swatches]));

    // 15.2 & 15.5 6 个独立色源 + 自动配色保护
    const currentColors = PAL.groups(d.cfg, isDarkNow);
    const wells = el('div', 'pfWells');
    ROLE_KEYS.forEach((rk) => {
      const lbl = el('label', 'pfWell');
      const inp = el('input');
      inp.type = 'color';
      inp.id = `pfThemeWell_${rk}`;
      inp.value = currentColors[rk];
      inp.title = `${TS.roleNames[rk]} ${currentColors[rk].toUpperCase()}`;
      inp.setAttribute('aria-label', `${isDarkNow ? '深色' : '浅色'}${TS.roleNames[rk]}颜色`);
      inp.addEventListener('change', () => {
        const kind = isDarkNow ? 'dark' : 'light';
        const next = { ...d.cfg, [kind]: { ...(d.cfg[kind] || {}), [rk]: inp.value.toLowerCase() } };
        applyPreview(next, d.mode);
      });
      lbl.append(inp, el('span', '', TS.roleNames[rk]));
      wells.append(lbl);
    });

    const seedRow = el('div', 'pfSeedRow');
    const seedPicker = el('input');
    seedPicker.type = 'color';
    seedPicker.id = 'pfThemeSeedPicker';
    seedPicker.value = d.cfg.seed;
    seedPicker.setAttribute('aria-label', '选择主色种子');

    const seedHex = el('input', 'pfSeedHex');
    seedHex.id = 'pfThemeSeedHex';
    seedHex.maxLength = 7;
    seedHex.value = d.cfg.seed.toUpperCase();
    seedHex.setAttribute('aria-label', '主色十六进制');

    function handleSeedChange(nextSeed) {
      if (!/^#[0-9a-f]{6}$/i.test(nextSeed)) return;
      if (TS.hasManualOverrides(d.cfg)) {
        // 若存在手动修改的 6 色，严禁静默清除，弹出保护确认
        const box = el('div', 'tideForm');
        box.append(sheet.note('检测到您当前主题已手动微调了独立色源（底色/表面/内衬/文字/辅色）。直接按主色生成会重建明暗两套色板，请选择处理方式：'));
        const acts = el('div', 'tideActions');
        acts.append(
          button('仅改主色并保留手工 6 色', 'tideMiniBtn accent', () => {
            const next = TS.applySeed(d.cfg, nextSeed, true);
            const kind = isDarkNow ? 'dark' : 'light';
            next[kind] = { ...(next[kind] || {}), seed: nextSeed.toLowerCase() };
            sheet.dismiss('已更新主色并完整保留手工色板');
            applyPreview(next, d.mode);
          }),
          button('重新生成完整协调色板', 'tideMiniBtn solid', () => {
            sheet.dismiss('已基于新主色重算协调色板');
            applyPreview(TS.applySeed(d.cfg, nextSeed, false), d.mode);
          }),
          button('取消不修改', 'tideMiniBtn', () => {
            sheet.dismiss();
            app.render();
          }),
        );
        box.append(acts);
        sheet.present('保护手工色板确认', box);
        return;
      }
      applyPreview(TS.applySeed(d.cfg, nextSeed, false), d.mode);
    }

    seedPicker.addEventListener('change', () => handleSeedChange(seedPicker.value));
    seedHex.addEventListener('change', () => {
      const v = seedHex.value.trim();
      handleSeedChange(v.startsWith('#') ? v : `#${v}`);
    });
    const applySeedBtn = button('按主色协调重算', 'tideMiniBtn', () => handleSeedChange(seedHex.value.trim()));
    applySeedBtn.id = 'pfThemeApplySeedBtn';
    seedRow.append(el('span', '', '主色自动配色'), seedPicker, seedHex, applySeedBtn);

    // 三滑杆：玻璃透明度、背景模糊、色彩浓度
    const sliders = el('div', 'tideForm');
    Object.entries(TS.ranges).forEach(([k, [lbl, min, max, unit]]) => {
      const row = el('label', 'pfRangeRow');
      const inp = el('input');
      inp.type = 'range';
      inp.id = `pfThemeRange_${k}`;
      inp.min = String(min);
      inp.max = String(max);
      const curDisp = k === 'opacity' ? 100 - d.cfg.opacity : d.cfg[k];
      inp.value = String(curDisp);
      const out = el('output', '', `${curDisp}${unit}`);
      inp.addEventListener('input', () => {
        out.textContent = `${inp.value}${unit}`;
      });
      inp.addEventListener('change', () => {
        const nextVal = k === 'opacity' ? 100 - Number(inp.value) : Number(inp.value);
        applyPreview({ ...d.cfg, [k]: nextVal }, d.mode);
      });
      row.append(el('span', '', lbl), inp, out);
      sliders.append(row);
    });

    const resetPresetBtn = button(`恢复「${d.cfg.name}」出厂预设`, 'tideMiniBtn', () => {
      const resetCfg = TS.preset(d.cfg.id);
      applyPreview(resetCfg, d.mode, { customId: null, customName: '' });
      notify(`已重置预览为「${resetCfg.name}」默认色板（未影响其他预设或自定义主题）`);
    });
    resetPresetBtn.id = 'pfThemeResetPresetBtn';

    host.append(makeCard(
      `六色源独立编辑（当前：${isDarkNow ? '深色' : '浅色'}色组）`,
      '点击下方任意色块仅调整当前明暗模式；修改主色如存在手工微调会弹窗保护',
      [wells, seedRow, sliders, resetPresetBtn],
    ));

    // 15.3 跨模块实时预览 & 业务语义色安全检视
    const previewGrid = el('div', 'pfPreviewGrid');
    [
      ['今日 Today', '剩余 18 分钟', '开始训练'],
      ['训练 Workout', '3 组 × 12 次', '下一项'],
      ['记录 Records', '69.9 kg · 趋势稳定', '记一笔'],
      ['AI Coach', '已参照 R8 与记录', '发送问题'],
      ['我的 Profile', `${displayName()} · 实底列表`, '已保存'],
      ['周计划预览', '多目标周排程样本', '排程预览'],
    ].forEach(([mTitle, mSub, mCta]) => {
      const card = el('div', 'pfMiniModule');
      const inner = el('div', 'pfMiniModuleCard');
      inner.append(el('strong', '', mTitle), el('small', '', mSub));
      card.append(inner, el('span', 'pfMiniCta', mCta));
      previewGrid.append(card);
    });

    const semRow = el('div', 'tideChips');
    [
      ['rehab', '康复'],
      ['strength', '力量'],
      ['cardio', '有氧'],
      ['fatloss', '减脂'],
      ['ok', '正常/通过'],
      ['warn', '观察/提示'],
      ['err', '错误'],
      ['stop', '明确停做'],
    ].forEach(([cls, txt]) => {
      semRow.append(el('span', `tideBadge ${cls}`, txt));
    });

    const reviewLink = el('a', 'tideMiniBtn accent', '打开全屏 6 模块矩阵预览 ↗');
    reviewLink.href = 'review.html';
    reviewLink.target = '_blank';
    reviewLink.rel = 'noopener';

    host.append(makeCard(
      '六模块联动预览与业务语义色保护',
      '所有业务语义色已通过 RehabPalette 对比度自动校准（≥ 4.65:1），不随品牌主色混淆',
      [previewGrid, semRow, reviewLink],
    ));

    // 15.4 独立命名自定义主题方案（[新增设计]）
    const customList = TS.getCustomThemes();
    const saveNamedRow = el('div', 'tideActions');
    const nameInp = el('input', 'tideInput');
    nameInp.id = 'pfCustomThemeNameInp';
    nameInp.style.flex = '1';
    nameInp.placeholder = '输入主题名称（如：我的低饱和海洋）';
    const saveNamedBtn = button('保存为我的主题', 'tideMiniBtn solid', () => {
      const name = nameInp.value.trim();
      if (!name) { notify('请输入主题名称'); return; }
      TS.saveCustomTheme({ name, cfg: d.cfg, mode: d.mode });
      nameInp.value = '';
      app.render();
      notify(`已保存独立命名主题「${name}」（原预设未受影响，可随时点“应用”切换）`);
    });
    saveNamedBtn.id = 'pfSaveCustomThemeBtn';
    saveNamedRow.append(nameInp, saveNamedBtn);

    const customNodes = [saveNamedRow];
    if (!customList.length) {
      customNodes.push(el('p', 'note', '暂无已保存的独立命名主题。'));
    } else {
      const list = el('div', 'pfList');
      customList.forEach((ct) => {
        const isCurrentCustom = d.activeCustomId === ct.id;
        const acts = el('div', 'tideActions');
        const applyBtn = button(isCurrentCustom ? '已激活' : '应用', 'tideMiniBtn accent', () => {
          TS.applyCustomTheme(ct.id, { previewOnly: false });
          draftState = null;
          app.clearDirty();
          app.render();
          notify(`已切换至自定义主题「${ct.name}」（原预设保持完整）`);
        });
        applyBtn.id = `pfCustomThemeApply_${ct.id}`;
        if (isCurrentCustom) applyBtn.disabled = true;

        const renameBtn = button('重命名', 'tideMiniBtn', () => {
          const rBox = el('div', 'tideForm');
          const rInp = el('input', 'tideInput');
          rInp.id = 'pfRenameThemeInp';
          rInp.value = ct.name;
          const rBtns = el('div', 'tideActions');
          const rSave = button('保存名称', 'tideMiniBtn solid', () => {
            const nextName = rInp.value.trim();
            if (!nextName) { notify('名称不能为空'); return; }
            TS.renameCustomTheme(ct.id, nextName);
            if (d.activeCustomId === ct.id) d.activeCustomName = nextName;
            sheet.dismiss(`已重命名为「${nextName}」`);
            app.render();
          });
          rSave.id = 'pfRenameThemeSaveBtn';
          rBtns.append(button('取消', 'tideMiniBtn', () => sheet.dismiss()), rSave);
          rBox.append(rInp, rBtns);
          sheet.present(`重命名自定义主题：${ct.name}`, rBox);
        });
        renameBtn.id = `pfCustomThemeRename_${ct.id}`;

        const dupBtn = button('复制', 'tideMiniBtn', () => {
          TS.duplicateCustomTheme(ct.id);
          app.render();
          notify(`已复制自定义主题「${ct.name}」`);
        });
        dupBtn.id = `pfCustomThemeDup_${ct.id}`;

        const delBtn = button('删除', 'tideMiniBtn danger', () => {
          TS.deleteCustomTheme(ct.id);
          if (d.activeCustomId === ct.id) {
            draftState = null;
            app.clearDirty();
          }
          app.render();
          notify(`已删除自定义主题「${ct.name}」（原预设不受影响）`);
        });
        delBtn.id = `pfCustomThemeDel_${ct.id}`;

        acts.append(applyBtn, renameBtn, dupBtn, delBtn);
        list.append(app.makeRow({
          id: `pfCustomTheme_${ct.id}`,
          icon: 'palette',
          tone: isCurrentCustom ? 'ok' : '',
          title: ct.name,
          badge: isCurrentCustom ? '当前使用' : (ct.mode === 'dark' ? '深色' : ct.mode === 'light' ? '浅色' : '跟随系统'),
          badgeTone: isCurrentCustom ? 'ok' : '',
          sub: `基底预设：${ct.cfg?.name || ct.cfg?.id}`,
          trailingEl: acts,
        }));
      });
      customNodes.push(list);
    }

    host.append(makeCard(
      '我的自定义命名主题',
      '独立保存于 rehab.tide.v3x.customThemes，不改写原预设存储格式',
      customNodes,
      { badge: '新增设计', badgeTone: 'newDesign' },
    ));

    // 15.6 生产迁移说明（theme.js -> Tide Theme Engine）
    host.append(makeFold('生产主题配置迁移说明（旧版主题 → Tide）', [
      el('small', 'secondary', '• 原生产 theme.js 存储键 rehab_pro_theme_cfg 含 { mode: blue|purple|green|amber|rose|teal|orange|custom|monet, seed, colorMode }。'),
      el('small', 'secondary', '• 正式接入时将一次性只读映射到 Tide 预设或自定义 seed：green→forest, blue/teal→ocean, amber/orange→amber, purple/rose→lavender，并保留用户原 colorMode。'),
      el('small', 'secondary', '• 本阶段原型严格不执行生产数据迁移或修改 theme.js。'),
    ], false));

    return host;
  }

  /* ---------- 16 & 20.1 训练语音与系统偏好 ---------- */
  function renderVoice(app) {
    const { el, button, makeCard, makeRow, makeSwitch, makeTag, sheet, notify } = app;
    const v = app.state.voice;
    const prefs = app.state.preferences;
    const host = el('div', 'pfSectionGroup');

    if (app.isSessionActive()) {
      const strip = el('div', 'tideStrip');
      const sb = el('div', 'tideStripBody');
      sb.append(
        el('strong', '', '当前有活动训练正在执行（运行时保护已生效）'),
        el('small', '', '修改语音开关、语速或优先级将平滑作用于下一条播报队列，绝不重置当前计时器或丢失训练进度。'),
      );
      strip.append(app.icon('wave'), sb);
      host.append(strip);
    }

    // 日常设置 + 四种引擎优先级
    const dailyForm = el('div', 'tideForm');
    const swRow = makeRow({
      id: 'pfVoiceEnableRow',
      icon: v.enabled ? 'volume' : 'mute',
      tone: v.enabled ? 'ok' : '',
      title: '开启训练语音播报',
      sub: v.enabled ? '组间倒计时、下一项动作与结束提醒会语音提示' : '已静音，仅保留界面视觉提示',
      trailingEl: makeSwitch(v.enabled, '训练语音开关', (on) => {
        v.enabled = on;
        app.render();
        notify(on ? '已开启训练语音（不影响当前活动训练计时）' : '已关闭训练语音');
      }),
    });

    const prioSeg = el('div', 'pfSeg');
    [
      ['online-first', '在线优先'],
      ['local-first', '本地优先'],
      ['online-only', '仅在线'],
      ['local-only', '仅本地'],
    ].forEach(([val, lbl]) => {
      const b = button(lbl, '', () => {
        v.priority = val;
        app.render();
        notify(`语音引擎优先级已切换为：${lbl}`);
      });
      b.id = `pfVoicePrio_${val}`;
      b.setAttribute('aria-pressed', String(v.priority === val));
      prioSeg.append(b);
    });

    const rateRow = el('label', 'pfRangeRow');
    const rateInp = el('input');
    rateInp.type = 'range';
    rateInp.id = 'pfVoiceRateInp';
    rateInp.min = '0.6';
    rateInp.max = '1.8';
    rateInp.step = '0.1';
    rateInp.value = String(v.rate);
    const rateOut = el('output', '', `${v.rate.toFixed(1)}x`);
    rateInp.addEventListener('input', () => { rateOut.textContent = `${Number(rateInp.value).toFixed(1)}x`; });
    rateInp.addEventListener('change', () => {
      v.rate = Number(rateInp.value);
      app.render();
    });
    rateRow.append(el('span', '', '播报语速'), rateInp, rateOut);

    const localSel = el('select', 'tideSelect');
    localSel.id = 'pfVoiceLocalSelect';
    v.localVoices.forEach((lv) => {
      const o = el('option', '', `${lv.name}${lv.available ? '（可用）' : '（系统未下载 · 不可用）'}`);
      o.value = lv.id;
      if (!lv.available) o.disabled = true;
      if (v.selectedLocalVoiceId === lv.id) o.selected = true;
      localSel.append(o);
    });
    localSel.addEventListener('change', () => {
      v.selectedLocalVoiceId = localSel.value;
      notify('已更新本地备用语音音色');
    });
    const fLocal = el('label', 'tideField');
    fLocal.append(el('span', '', '本地 Web Speech 语音选择（自动标示不可用语音）'), localSel);

    // 测试播报（完全模拟，支持模拟在线失败回退）
    const testInp = el('input', 'tideInput');
    testInp.id = 'pfVoiceTestTextInp';
    testInp.value = v.testText;
    const simFailCheck = el('input');
    simFailCheck.type = 'checkbox';
    simFailCheck.id = 'pfVoiceSimFailCheck';
    simFailCheck.checked = v.simulateOnlineError;
    simFailCheck.addEventListener('change', () => { v.simulateOnlineError = simFailCheck.checked; });
    const simFailLbl = el('label', 'tideCheck');
    simFailLbl.append(simFailCheck, el('span', '', '模拟在线音源超时/失败（验证回退恢复路径）'));

    const testStatus = el('p', 'note', v.testResult || '点击下方按钮进行模拟测试播报（原型不发送真实在线 TTS 请求）');
    testStatus.id = 'pfVoiceTestStatus';
    const testBtn = button('模拟测试播报', 'tideMiniBtn accent', () => {
      v.testText = testInp.value.trim() || '测试播报';
      if (!v.enabled) {
        v.testResult = '语音当前处于关闭状态，未执行播报。';
      } else if (v.simulateOnlineError && (v.priority === 'online-first' || v.priority === 'online-only')) {
        if (v.priority === 'online-first') {
          v.testResult = `在线音源模拟超时（>${v.timeoutMs} ms），已按「在线优先」策略自动回退至本地语音「${v.localVoices.find((x) => x.id === v.selectedLocalVoiceId)?.name}」完成播报。`;
        } else {
          v.testResult = '在线音源模拟失败且当前为「仅在线」模式，请检查音源 URL、切换为“在线优先”或改用“仅本地”。';
        }
      } else {
        const eng = v.priority.startsWith('local')
          ? v.localVoices.find((x) => x.id === v.selectedLocalVoiceId)?.name
          : (v.legadoEngines[0]?.name || '本地语音');
        v.testResult = `模拟播报成功（语速 ${v.rate.toFixed(1)}x · 使用引擎：${eng}，未发起真实请求）。`;
      }
      app.render();
    });
    testBtn.id = 'pfVoiceTestBtn';

    dailyForm.append(swRow, el('strong', '', '引擎优先级策略'), prioSeg, rateRow, fLocal, testInp, simFailLbl, testBtn, testStatus);
    host.append(makeCard('训练语音与引擎策略', '支持在线优先 / 本地优先 / 仅在线 / 仅本地', [dailyForm]));

    // Legado 在线音源管理
    const legBtns = el('div', 'tideActions');
    const importLegBtn = button('导入 Legado JSON', 'tideMiniBtn accent', () => openImportLegadoSheet(app));
    importLegBtn.id = 'pfLegadoImportBtn';
    const addLegBtn = button('手动新增音源', 'tideMiniBtn solid', () => openEditLegadoSheet(app, null));
    legBtns.append(importLegBtn, addLegBtn);

    const legList = el('div', 'pfList');
    if (!v.legadoEngines.length) {
      legList.append(el('p', 'note', '当前无在线 Legado 音源，在线策略将回退到本地 Web Speech。'));
    } else {
      v.legadoEngines.forEach((eng) => {
        legList.append(makeRow({
          id: `pfLegadoRow_${eng.id}`,
          icon: 'globe',
          title: eng.name,
          badge: eng.contentType || 'audio/mpeg',
          sub: `${eng.url} · 语速表达式：${eng.speedExpr || '默认'}`,
          onClick: () => openEditLegadoSheet(app, eng),
        }));
      });
    }
    host.append(makeCard('Legado 在线音源列表', '点击音源进入独立详情页编辑 URL、Header JSON 与语速表达式', [legList, legBtns]));

    // 缓存与超时控制
    const cacheForm = el('div', 'tideForm');
    const cacheRow = makeRow({
      title: '启用 MP3 语音缓存',
      sub: `当前模拟缓存占用：${v.cacheSizeMb.toFixed(1)} MB（${v.cacheClips} 条短句 · 独立于训练记录）`,
      trailingEl: makeSwitch(v.cacheEnabled, '启用 MP3 缓存', (on) => {
        v.cacheEnabled = on;
        app.render();
      }),
    });
    const toInp = el('input', 'tideInput');
    toInp.id = 'pfVoiceTimeoutInp';
    toInp.type = 'number';
    toInp.min = 1000;
    toInp.max = 15000;
    toInp.step = 500;
    toInp.value = String(v.timeoutMs);
    toInp.addEventListener('change', () => {
      v.timeoutMs = Math.max(1000, Math.min(15000, Number(toInp.value) || 4000));
      app.render();
      notify(`在线语音首字节超时已设为 ${v.timeoutMs} ms`);
    });
    const fTo = el('label', 'tideField');
    fTo.append(el('span', '', '在线首字节超时（毫秒 ms，范围 1000–15000）'), toInp);
    const clearCacheBtn = button('清空语音缓存（不影响训练历史）', 'tideMiniBtn danger', () => {
      v.cacheSizeMb = 0;
      v.cacheClips = 0;
      app.render();
      notify('已清空模拟语音缓存，训练与健康数据保持完整');
    });
    clearCacheBtn.id = 'pfVoiceClearCacheBtn';
    cacheForm.append(cacheRow, fTo, clearCacheBtn);
    host.append(makeCard('语音缓存与超时设置', '仅清理音频缓存，不触及任何训练或健康数据', [cacheForm]));

    // 20.1 语言、触觉反馈与训练提示偏好
    const sysPrefList = el('div', 'pfList');
    const langSel = el('select', 'tideSelect');
    langSel.id = 'pfPrefLangSelect';
    langSel.style.width = 'auto';
    [['zh-CN', '简体中文'], ['en-US', 'English']].forEach(([val, lbl]) => {
      const o = el('option', '', lbl);
      o.value = val;
      if (prefs.language === val) o.selected = true;
      langSel.append(o);
    });
    langSel.addEventListener('change', () => {
      prefs.language = langSel.value;
      notify(`界面语言偏好已保存为：${langSel.value}`);
    });
    sysPrefList.append(
      makeRow({ icon: 'globe', title: '界面语言', sub: '保留生产支持的语言选项（不凭空新增系统权限）', trailingEl: langSel }),
      makeRow({
        icon: 'smartphone',
        title: '触觉反馈（Haptics）',
        sub: '组间切换、完成打卡与重要确认时提供轻量震动反馈',
        trailingEl: makeSwitch(prefs.haptics, '触觉反馈', (on) => { prefs.haptics = on; app.render(); }),
      }),
      makeRow({
        icon: 'clock',
        title: '组间最后 3 秒倒计时提示音',
        sub: '在专注圆盘休息结束前发出温和提示音',
        trailingEl: makeSwitch(prefs.trainingCountdownBeep, '倒计时提示音', (on) => { prefs.trainingCountdownBeep = on; app.render(); }),
      }),
      makeRow({
        icon: 'shield',
        title: '训练执行期间防息屏提示',
        sub: '复用浏览器 Wake Lock 语义提示（支持时生效）',
        trailingEl: makeSwitch(prefs.keepScreenWakeLockHint, '防息屏提示', (on) => { prefs.keepScreenWakeLockHint = on; app.render(); }),
      }),
    );
    host.append(makeCard('语言、触觉反馈与常规使用偏好', '与 Workout 共享同一运行时偏好', [sysPrefList]));

    return host;
  }

  function openImportLegadoSheet(app) {
    const { el, button, sheet, notify } = app;
    const form = el('div', 'tideForm');
    const inp = el('textarea', 'tideTextarea');
    inp.id = 'pfLegadoImportInput';
    inp.placeholder = '粘贴 Legado TTS JSON（支持单个对象或数组，必须包含 url 字段）';
    const previewBox = el('div', 'pfCard inset');
    const errEl = el('p', 'note', '输入后可先点击「预览解析结果」，校验通过后再确认导入。');
    let parsedEngines = null;

    const previewBtn = button('预览解析结果', 'tideMiniBtn', () => {
      try {
        const raw = JSON.parse(inp.value);
        const list = Array.isArray(raw) ? raw : [raw];
        if (!list.length || list.some((it) => !it || typeof it !== 'object' || !String(it.url || '').trim())) {
          throw new Error('每条 Legado 配置必须为对象且包含非空 url 字段');
        }
        parsedEngines = list.map((it, idx) => ({
          id: String(it.id || `legado-imp-${Date.now()}-${idx}`),
          name: String(it.name || `导入音源 ${idx + 1}`).trim(),
          url: String(it.url).trim(),
          contentType: String(it.contentType || 'audio/mpeg'),
          speedParam: String(it.speedParam || 'rate'),
          speedExpr: String(it.speedExpr || '(rate - 1) * 50'),
          headerJson: typeof it.header === 'string' ? it.header : JSON.stringify(it.header || {}),
          timeoutMs: Number(it.timeoutMs) || 4000,
        }));
        previewBox.replaceChildren(
          el('strong', '', `解析成功：共 ${parsedEngines.length} 条音源（尚未写入）`),
          ...parsedEngines.map((e) => el('small', 'secondary', `• ${e.name} — ${e.url}`)),
        );
        errEl.textContent = '格式校验通过，点击「确认导入」追加到音源列表。';
        errEl.style.color = 'var(--success)';
      } catch (e) {
        parsedEngines = null;
        previewBox.replaceChildren();
        errEl.textContent = `解析失败：${e.message}（原有音源列表保持不变）`;
        errEl.style.color = 'var(--stop)';
      }
    });
    previewBtn.id = 'pfLegadoPreviewBtn';

    const confirmBtn = button('确认导入音源', 'tideMiniBtn solid', () => {
      if (!parsedEngines) {
        previewBtn.click();
        if (!parsedEngines) return;
      }
      app.state.voice.legadoEngines.push(...parsedEngines);
      sheet.dismiss(`已导入 ${parsedEngines.length} 条 Legado 音源`);
      app.render();
    });
    confirmBtn.id = 'pfLegadoConfirmImportBtn';

    const btns = el('div', 'tideActions');
    btns.append(button('取消', 'tideMiniBtn', () => sheet.dismiss()), previewBtn, confirmBtn);
    form.append(inp, errEl, previewBox, btns);
    sheet.present('导入 Legado 在线音源', form);
  }

  function openEditLegadoSheet(app, existing) {
    const { el, button, sheet, notify } = app;
    const isNew = !existing;
    const eng = existing ? app.F.DEEP_CLONE(existing) : {
      id: `legado-${Date.now().toString().slice(-5)}`,
      name: '',
      url: 'https://tts.example.invalid/speak',
      contentType: 'audio/mpeg',
      speedParam: 'rate',
      speedExpr: '(rate - 1) * 50',
      headerJson: '{}',
      timeoutMs: 4000,
    };

    const form = el('div', 'tideForm');
    const nameInp = el('input', 'tideInput');
    nameInp.value = eng.name;
    const urlInp = el('input', 'tideInput');
    urlInp.value = eng.url;
    const ctInp = el('input', 'tideInput');
    ctInp.value = eng.contentType;
    const spParamInp = el('input', 'tideInput');
    spParamInp.value = eng.speedParam;
    const spExprInp = el('input', 'tideInput');
    spExprInp.value = eng.speedExpr;
    const hdrInp = el('textarea', 'tideTextarea');
    hdrInp.id = 'pfLegadoHeaderInp';
    hdrInp.value = eng.headerJson || '{}';
    const hdrErr = el('small', 'secondary', '仅校验合法 JSON 对象；敏感 Authorization 字段请勿明文记录在日志或截图中。');

    const wrap = (lbl, n) => {
      const f = el('label', 'tideField');
      f.append(el('span', '', lbl), n);
      return f;
    };
    const grid = el('div', 'pfGrid2');
    grid.append(wrap('音源名称', nameInp), wrap('Content-Type', ctInp), wrap('语速参数名', spParamInp), wrap('语速表达式', spExprInp));

    const btns = el('div', 'tideActions');
    if (!isNew) {
      btns.append(button('删除此音源', 'tideMiniBtn danger', () => {
        const rem = app.state.voice.legadoEngines.filter((x) => x.id !== eng.id);
        const cBox = el('div', 'tideForm');
        cBox.append(sheet.note(
          rem.length
            ? `删除后将剩余 ${rem.length} 个在线音源；当前优先级「${app.voicePriorityLabel()}」保持有效。`
            : '这是最后一个在线音源；删除后在线策略将无法使用在线 TTS，并自动回退至本地 Web Speech。',
        ));
        const cBtns = el('div', 'tideActions');
        cBtns.append(
          button('取消', 'tideMiniBtn', () => sheet.back()),
          button('确认删除', 'tideMiniBtn danger', () => {
            app.state.voice.legadoEngines = rem;
            sheet.dismiss('已删除该在线音源');
            app.render();
          }),
        );
        cBox.append(cBtns);
        sheet.present('删除音源影响提示', cBox);
      }));
    }
    btns.append(
      button('取消', 'tideMiniBtn', () => sheet.dismiss()),
      button('校验并保存音源', 'tideMiniBtn solid', () => {
        if (!nameInp.value.trim() || !urlInp.value.trim()) { notify('请填写名称和 URL'); return; }
        try {
          const parsed = JSON.parse(hdrInp.value.trim() || '{}');
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Header 必须为 JSON 对象');
          eng.headerJson = JSON.stringify(parsed);
        } catch (e) {
          hdrErr.textContent = `Header JSON 格式错误：${e.message}`;
          hdrErr.style.color = 'var(--stop)';
          notify('Header JSON 格式无效');
          return;
        }
        eng.name = nameInp.value.trim();
        eng.url = urlInp.value.trim();
        eng.contentType = ctInp.value.trim() || 'audio/mpeg';
        eng.speedParam = spParamInp.value.trim() || 'rate';
        eng.speedExpr = spExprInp.value.trim();
        if (isNew) app.state.voice.legadoEngines.push(eng);
        else Object.assign(existing, eng);
        sheet.dismiss('已保存 Legado 音源配置');
        app.render();
      }),
    );

    form.append(wrap('接口 URL', urlInp), grid, wrap('Header JSON（脱敏校验）', hdrInp), hdrErr, btns);
    sheet.present(isNew ? '新增 Legado 音源' : `编辑音源：${eng.name}`, form);
  }

  window.ProfilePreferences = { renderAppearance, renderVoice };
})();
