/* Rehab Tide Phase 04 — P06 数据同步、备份导入恢复、加密 AI 同步与实验/系统诊断 */
(() => {
  'use strict';

  /* ---------- 17. 数据与同步 ---------- */
  function renderSync(app) {
    const { el, button, makeCard, makeRow, makeTag, makeFold, sheet, notify } = app;
    const ds = app.state.dataSync;
    const host = el('div', 'pfSectionGroup');

    // 17.1 同步健康总览（区分：本地保存 / 同步中 / 云端成功 / 失败 / 离线 / 未配置）
    const statusMap = {
      cloud: { label: '云端同步成功', tone: 'ok', desc: `本地已保存，最近云端成功时间：${ds.lastSuccessAt}` },
      local: { label: '本地已保存', tone: '', desc: '仅本地模式正常运行中，数据保留于本机。' },
      syncing: { label: '正在同步…', tone: 'accent', desc: '模拟正在对齐云端快照。' },
      error: { label: '同步失败（本地数据完整）', tone: 'danger', desc: ds.lastError || '上次云端上传受阻，本地修改已保留在待重试队列。' },
      unconfigured: { label: '尚未配置云端同步', tone: 'warn', desc: '请先填写 S3 或 WebDAV 凭据，或使用仅本地模式。' },
    };
    const effectiveState = ds.offlineSimulated
      ? { label: '当前离线（本地已保存，未丢失）', tone: 'warn', desc: '网络断开时读写均正常保存在本地，恢复联网后可重试队列。' }
      : (ds.mode === 'none' ? statusMap.local : (statusMap[ds.healthState] || statusMap.local));

    const statGrid = el('div', 'pfKvGrid');
    [
      ['当前模式', ds.mode === 'none' ? '仅本地' : ds.mode.toUpperCase()],
      ['同步健康状态', effectiveState.label],
      ['最近尝试 / 成功', `${ds.lastAttemptAt || '无'} / ${ds.lastSuccessAt || '无'}`],
      ['待处理队列 / 冲突', `待重试 ${ds.pendingQueue.length} 项 · 冲突 ${ds.conflicts.length} 项`],
      ['最近可用快照', ds.snapshots[0] ? `${ds.snapshots[0].date}` : '暂无'],
    ].forEach(([k, v]) => {
      const c = el('div', 'pfKvCell');
      c.append(el('span', '', k), el('strong', '', v));
      statGrid.append(c);
    });

    const diagP = el('p', 'note', effectiveState.desc);
    const offlineRow = makeRow({
      id: 'pfSyncOfflineRow',
      icon: ds.offlineSimulated ? 'wifiOff' : 'cloud',
      tone: ds.offlineSimulated ? 'warn' : 'ok',
      title: '模拟离线状态测试',
      sub: '验证离线时本地保存正常、不会误报数据丢失',
      trailingEl: app.makeSwitch(ds.offlineSimulated, '模拟离线状态', (on) => {
        ds.offlineSimulated = on;
        app.render();
        notify(on ? '已切换模拟离线：本地数据正常保存' : '已恢复模拟在线状态');
      }),
    });

    host.append(makeCard('数据状态与同步健康（Local-first）', '本地保存成功不等于云端已经同步成功', [statGrid, diagP, offlineRow], {
      badge: effectiveState.label,
      badgeTone: effectiveState.tone,
    }));

    // 17.2 同步方式选择与凭据配置（切换模式不清空其他已保存配置，凭据遮蔽）
    const modeSeg = el('div', 'pfSeg');
    [['none', '仅本地'], ['s3', 'S3 对象存储'], ['webdav', 'WebDAV']].forEach(([mVal, mLbl]) => {
      const b = button(mLbl, '', () => {
        ds.mode = mVal;
        if (mVal === 'none') ds.healthState = 'local';
        else if (ds.healthState === 'local') ds.healthState = 'cloud';
        app.render();
        notify(`已切换为「${mLbl}」（其他模式已保存字段完整保留）`);
      });
      b.id = `pfSyncMode_${mVal}`;
      b.setAttribute('aria-pressed', String(ds.mode === mVal));
      modeSeg.append(b);
    });

    const cfgForm = el('div', 'tideForm');
    cfgForm.append(modeSeg);

    const wrap = (lbl, n) => {
      const f = el('label', 'tideField');
      f.append(el('span', '', lbl), n);
      return f;
    };

    let tempSecret = '';
    if (ds.mode === 'none') {
      cfgForm.append(el('p', 'note', '「仅本地」模式下无需任何云端账号即可正常记录与训练，建议定期通过「备份与导出」保存 JSON 副本。'));
    } else if (ds.mode === 's3') {
      const ep = el('input', 'tideInput'); ep.id = 'pfS3Endpoint'; ep.value = ds.s3.endpoint;
      const rg = el('input', 'tideInput'); rg.id = 'pfS3Region'; rg.value = ds.s3.region;
      const bk = el('input', 'tideInput'); bk.id = 'pfS3Bucket'; bk.value = ds.s3.bucket;
      const ak = el('input', 'tideInput'); ak.id = 'pfS3AccessKey'; ak.value = ds.s3.accessKey;
      const sk = el('input', 'tideInput'); sk.id = 'pfS3Secret'; sk.type = 'password';
      sk.placeholder = `已遮蔽（${ds.s3.secretMasked}），输入可更新（不持久化明文）`;
      sk.addEventListener('input', () => { tempSecret = sk.value; });
      const grid = el('div', 'pfGrid2');
      grid.append(wrap('Endpoint', ep), wrap('Region', rg), wrap('Bucket', bk), wrap('Access Key', ak));
      cfgForm.append(grid, wrap('Secret Key（默认遮蔽）', sk));
      const saveBtn = button('保存 S3 配置（模拟）', 'tideMiniBtn solid', () => {
        ds.s3.endpoint = ep.value.trim();
        ds.s3.region = rg.value.trim();
        ds.s3.bucket = bk.value.trim();
        ds.s3.accessKey = ak.value.trim();
        if (tempSecret.trim()) {
          ds.s3.secretMasked = app.maskSecret(tempSecret);
          tempSecret = '';
          sk.value = '';
        }
        app.render();
        notify('已保存 S3 同步配置（凭据已脱敏遮蔽）');
      });
      saveBtn.id = 'pfSyncSaveCfgBtn';
      cfgForm.append(saveBtn);
    } else if (ds.mode === 'webdav') {
      const url = el('input', 'tideInput'); url.id = 'pfDavUrl'; url.value = ds.dav.url;
      const usr = el('input', 'tideInput'); usr.id = 'pfDavUser'; usr.value = ds.dav.user;
      const path = el('input', 'tideInput'); path.id = 'pfDavPath'; path.value = ds.dav.path;
      const pwd = el('input', 'tideInput'); pwd.id = 'pfDavPass'; pwd.type = 'password';
      pwd.placeholder = `已遮蔽（${ds.dav.passMasked}），输入可更新（不持久化明文）`;
      pwd.addEventListener('input', () => { tempSecret = pwd.value; });
      const grid = el('div', 'pfGrid2');
      grid.append(wrap('WebDAV URL', url), wrap('用户名', usr), wrap('远程文件路径', path));
      cfgForm.append(grid, wrap('密码 / App Password（默认遮蔽）', pwd));
      const saveBtn = button('保存 WebDAV 配置（模拟）', 'tideMiniBtn solid', () => {
        ds.dav.url = url.value.trim();
        ds.dav.user = usr.value.trim();
        ds.dav.path = path.value.trim();
        if (tempSecret.trim()) {
          ds.dav.passMasked = app.maskSecret(tempSecret);
          tempSecret = '';
          pwd.value = '';
        }
        app.render();
        notify('已保存 WebDAV 同步配置（凭据已脱敏遮蔽）');
      });
      saveBtn.id = 'pfSyncSaveCfgBtn';
      cfgForm.append(saveBtn);
    }

    host.append(makeCard('同步模式与凭据配置', '所有同步凭据默认遮蔽；原型不连接真实 S3 或 WebDAV 服务器', [cfgForm]));

    // 17.3 同步操作（含明确方向与影响说明，禁止笼统承诺）
    const syncActs = el('div', 'tideActions');
    const upBtn = button('模拟备份到云端（本地 → 云端）', 'tideMiniBtn solid', () => {
      if (ds.mode === 'none') { notify('当前为仅本地模式，请先选择 S3 或 WebDAV'); return; }
      if (ds.offlineSimulated) {
        ds.healthState = 'error';
        ds.lastAttemptAt = `${app.state.today} 22:12`;
        ds.lastError = '网络离线：无法访问云端存储，更改已进入待重试队列。';
        ds.pendingQueue.push({ id: `q-${Date.now()}`, op: 'upload', reason: '网络离线（模拟）', time: '22:12' });
        app.render();
        notify('处于离线状态，已将任务记入待重试队列，本地数据无损');
        return;
      }
      ds.healthState = 'cloud';
      ds.lastAttemptAt = `${app.state.today} 22:12`;
      ds.lastSuccessAt = `${app.state.today} 22:12`;
      ds.lastError = '';
      ds.pendingQueue = [];
      app.render();
      notify(`已模拟上传本地数据至 ${ds.mode.toUpperCase()}（本地 → 云端）`);
    });
    upBtn.id = 'pfSyncUploadBtn';

    const downBtn = button('从云端下载（云端 → 本地）', 'tideMiniBtn accent', () => {
      if (ds.mode === 'none') { notify('当前为仅本地模式'); return; }
      const box = el('div', 'tideForm');
      box.append(
        app.sheet.note('风险提示：从云端拉取并非无条件安全合并。生产机制会在导入前自动保存当前本地快照（pre-pull），并用云端归档校验后替换或按时间戳覆盖本地记录。'),
      );
      const bActs = el('div', 'tideActions');
      bActs.append(
        button('取消', 'tideMiniBtn', () => sheet.dismiss()),
        button('模拟执行下载（先建 pre-pull 快照）', 'tideMiniBtn solid', () => {
          ds.snapshots.unshift({
            id: `snap-prepull-${Date.now()}`,
            date: `${app.state.today} 22:14`,
            source: 'pre-pull（下载前自动保护）',
            protected: true,
            recordsTotal: Object.values(ds.summaryCounts).reduce((a, b) => a + b, 0),
            sizeKb: 845,
            note: '云端下载前本地自动快照',
          });
          ds.lastSuccessAt = `${app.state.today} 22:14`;
          ds.healthState = 'cloud';
          sheet.dismiss('已完成模拟云端下载（已生成 pre-pull 本地保护快照）');
          app.render();
        }),
      );
      box.append(bActs);
      sheet.present('确认云端下载影响', box);
    });
    downBtn.id = 'pfSyncDownloadBtn';

    const simFailBtn = button('模拟同步失败 + 产生冲突', 'tideMiniBtn warn', () => {
      ds.healthState = 'error';
      ds.lastAttemptAt = `${app.state.today} 22:15`;
      ds.lastError = 'HTTP 503：远端存储暂时不可达，且检测到远端存在较新冲突记录';
      ds.pendingQueue.push({ id: `q-${Date.now()}`, op: 'push', reason: '远端 503 服务超时', time: '22:15' });
      ds.conflicts.push({ id: `conf-${Date.now()}`, item: '2026-12-14 训练计划与体重记录', reason: '本地与远端同时发生修改（未自动覆盖）' });
      app.render();
      notify('已模拟同步失败与待处理冲突，本地数据完整保留');
    });
    simFailBtn.id = 'pfSyncSimFailBtn';

    const retryBtn = button(`重试失败队列 (${ds.pendingQueue.length})`, 'tideMiniBtn', () => {
      if (!ds.pendingQueue.length) { notify('当前无待重试任务'); return; }
      if (ds.offlineSimulated) { notify('当前仍处于离线状态，重试保留队列'); return; }
      ds.pendingQueue = [];
      ds.healthState = 'cloud';
      ds.lastError = '';
      ds.lastSuccessAt = `${app.state.today} 22:16`;
      app.render();
      notify('失败队列已模拟重试完成');
    });
    retryBtn.id = 'pfSyncRetryQueueBtn';
    retryBtn.disabled = ds.pendingQueue.length === 0;

    syncActs.append(upBtn, downBtn, retryBtn, simFailBtn);
    host.append(makeCard('同步操作', '方向与影响明确标识，不伪装冲突已自动解决', [syncActs]));

    // 17.4 同步诊断（自然语言优先，技术信息折叠且脱敏）
    const diagNodes = [];
    if (ds.pendingQueue.length) {
      const qBox = el('div', 'pfCard warn');
      qBox.append(
        el('strong', '', `待处理队列 (${ds.pendingQueue.length} 项)`),
        ...ds.pendingQueue.map((q) => el('small', 'secondary', `• [${q.time}] ${q.op} — ${q.reason}`)),
      );
      diagNodes.push(qBox);
    }
    if (ds.conflicts.length) {
      const cBox = el('div', 'pfCard danger');
      cBox.append(
        el('strong', '', `存在 ${ds.conflicts.length} 项未解决同步冲突（不会伪造已解决）`),
        ...ds.conflicts.map((c) => el('small', 'secondary', `• ${c.item}：${c.reason}`)),
        button('进入冲突人工核对说明', 'tideMiniBtn', () => {
          sheet.present('同步冲突排查说明', el('div', 'tideForm', '').append ? (() => {
            const d = el('div', 'tideForm');
            d.append(
              sheet.note('正式生产中可通过对比本地时间戳与远端归档决定保留本地或下载远端，原型仅人工标记确认。'),
              button('我已了解并手动清除测试冲突标识', 'tideMiniBtn accent', () => {
                ds.conflicts = [];
                sheet.dismiss('已清除模拟冲突记录');
                app.render();
              }),
            );
            return d;
          })() : el('p', 'note', '冲突核对'));
        }),
      );
      diagNodes.push(cBox);
    }
    if (!ds.pendingQueue.length && !ds.conflicts.length) {
      diagNodes.push(el('p', 'note', '当前队列为空、无冲突记录，同步状态健康。'));
    }

    const techDiag = JSON.stringify({
      mode: ds.mode,
      healthState: ds.healthState,
      offlineSimulated: ds.offlineSimulated,
      lastAttemptAt: ds.lastAttemptAt,
      lastSuccessAt: ds.lastSuccessAt,
      pendingCount: ds.pendingQueue.length,
      conflictCount: ds.conflicts.length,
      endpointHost: ds.mode === 's3' ? ds.s3.endpoint : ds.mode === 'webdav' ? ds.dav.url : 'local-only',
      credentialsIncluded: false,
    }, null, 2);
    diagNodes.push(makeFold('展开脱敏技术诊断详情（不含密钥或健康正文）', [el('pre', 'pfMonoBox', techDiag)], false));

    host.append(makeCard('同步诊断与恢复路径', '自然语言优先提示，技术详情按需展开', diagNodes));
    return host;
  }

  /* ---------- 18 & 19. 备份、导入导出、快照恢复与加密 AI 配置 ---------- */
  let importStep = 0; // 0:选文件 1:校验对比 2:确认完成
  let selectedImportSample = null;

  function renderBackup(app) {
    const { el, button, makeCard, makeRow, makeTag, makeFold, sheet, notify } = app;
    const ds = app.state.dataSync;
    const counts = ds.summaryCounts;
    const host = el('div', 'pfSectionGroup');

    // 18.1 & 18.2 本地数据摘要与导出
    const sumGrid = el('div', 'pfKvGrid');
    [
      ['动作库 / 方案库', `${counts.actions} 动作 · ${counts.routines} 方案`],
      ['训练历史 / 每日计划', `${counts.history} 次训练 · ${counts.dailyPlans} 天计划`],
      ['饮食 / 手动运动 / 体重', `${counts.food} 条饮食 · ${counts.exercise} 运动 · ${counts.weight} 体重`],
      ['康复周处方 / AI 对话', `${counts.rehabWeekly} 版处方 · ${counts.advice} 条对话`],
    ].forEach(([k, v]) => {
      const c = el('div', 'pfKvCell');
      c.append(el('span', '', k), el('strong', '', v));
      sumGrid.append(c);
    });

    const expBtns = el('div', 'tideActions');
    const expJsonBtn = button('模拟导出完整备份 (.json / .json.gz)', 'tideMiniBtn solid', () => {
      openExportPreviewSheet(app, 'full-json');
    });
    expJsonBtn.id = 'pfExportFullBtn';
    const expDietBtn = button('模拟导出饮食 CSV', 'tideMiniBtn', () => {
      openExportPreviewSheet(app, 'diet-csv');
    });
    expDietBtn.id = 'pfExportDietCsvBtn';
    const expTrainBtn = button('模拟导出训练 CSV', 'tideMiniBtn', () => {
      openExportPreviewSheet(app, 'training-csv');
    });
    expTrainBtn.id = 'pfExportTrainingCsvBtn';
    expBtns.append(expJsonBtn, expDietBtn, expTrainBtn);

    host.append(makeCard(
      '本地数据摘要与安全导出',
      '明确范围：完整备份含上述核心记录，不含 API 密钥明文、语音 MP3 缓存或未上传的临时文件附件',
      [sumGrid, expBtns],
    ));

    // 18.3 分步导入校验流程
    const importSamples = [
      {
        id: 'valid-full',
        fileName: 'rehab_backup_2026-12-14.json.gz',
        createdAt: '2026-12-14 20:00',
        schemaVersion: 3,
        valid: true,
        risks: [],
        counts: { ...counts, history: counts.history + 2, food: counts.food + 3 },
        note: 'SHA-256 校验通过，版本兼容。',
      },
      {
        id: 'drop-risk',
        fileName: 'old_backup_2026-10-01.json',
        createdAt: '2026-10-01 09:00',
        schemaVersion: 3,
        valid: true,
        risks: ['远端历史训练仅 14 条，远小于本地 68 条，导入将丢失近期记录！'],
        counts: { ...counts, history: 14, food: 40, advice: 120 },
        note: 'backup-import-pure.js 触发记录大幅减少风险警告。',
      },
      {
        id: 'corrupt-invalid',
        fileName: 'broken_export.json',
        createdAt: '未知',
        schemaVersion: 0,
        valid: false,
        risks: ['JSON 解析失败或缺少必需字段 schemaVersion / checksum 不匹配'],
        counts: null,
        note: '校验失败：安全门禁将彻底阻止导入，现有数据保持不变。',
      },
    ];

    const impNodes = [];
    if (importStep === 0 || !selectedImportSample) {
      impNodes.push(el('p', 'note', '第 1 步（选择备份文件）：以下提供 3 份代表性测试文件，演示真实分步校验、差异对比与无效包拦截。'));
      const list = el('div', 'pfList');
      importSamples.forEach((smp) => {
        list.append(makeRow({
          id: `pfImportSample_${smp.id}`,
          icon: 'fileText',
          tone: !smp.valid ? 'danger' : smp.risks.length ? 'warn' : 'ok',
          title: smp.fileName,
          badge: !smp.valid ? '无效文件演示' : smp.risks.length ? '含减量风险' : '完整有效',
          badgeTone: !smp.valid ? 'danger' : smp.risks.length ? 'warn' : 'ok',
          sub: `${smp.createdAt} · ${smp.note}`,
          onClick: () => {
            selectedImportSample = smp;
            importStep = 1;
            app.render();
          },
        }));
      });
      impNodes.push(list);
    } else if (importStep === 1) {
      const smp = selectedImportSample;
      const checkBox = el('div', `pfCard ${!smp.valid ? 'danger' : smp.risks.length ? 'warn' : 'ok'}`);
      checkBox.append(
        el('strong', '', !smp.valid ? '校验失败 · 已阻止导入' : `第 2 步：摘要与差异对比 (${smp.fileName})`),
        el('small', 'secondary', `创建日期：${smp.createdAt} · Schema 版本：v${smp.schemaVersion} · 当前版本：v3`),
      );
      if (smp.risks.length) {
        smp.risks.forEach((r) => checkBox.append(el('small', 'secondary', `⚠ 风险警告：${r}`)));
      }
      if (smp.valid && smp.counts) {
        checkBox.append(
          el('small', 'secondary', `数量对比 — 训练记录：备份 ${smp.counts.history} vs 本地 ${counts.history} · 饮食：备份 ${smp.counts.food} vs 本地 ${counts.food} · AI 对话：备份 ${smp.counts.advice} vs 本地 ${counts.advice}`),
          el('small', 'secondary', '影响说明：正式导入会先建立 pre-import 本地保护快照，再按完整覆盖方式写入。'),
        );
      }
      const stepBtns = el('div', 'tideActions');
      const cancelImpBtn = button('取消导入（保持原数据不变）', 'tideMiniBtn', () => {
        selectedImportSample = null;
        importStep = 0;
        app.render();
        notify('已取消导入，当前数据未做任何修改');
      });
      cancelImpBtn.id = 'pfImportCancelBtn';
      stepBtns.append(cancelImpBtn);
      if (smp.valid) {
        const execImpBtn = button('确认影响并执行模拟导入', 'tideMiniBtn solid', () => {
          if (app.isSessionActive()) {
            notify('检测到活动训练会话进行中，请先结束训练再执行整库导入恢复');
            return;
          }
          ds.snapshots.unshift({
            id: `snap-preimp-${Date.now()}`,
            date: `${app.state.today} 22:20`,
            source: 'pre-import（导入前自动保护）',
            protected: true,
            recordsTotal: Object.values(counts).reduce((a, b) => a + b, 0),
            sizeKb: 846,
            note: `导入 ${smp.fileName} 前保护`,
          });
          ds.summaryCounts = { ...smp.counts };
          importStep = 2;
          app.render();
          notify(`已模拟导入 ${smp.fileName}`);
        });
        execImpBtn.id = 'pfImportExecuteBtn';
        stepBtns.append(execImpBtn);
      }
      checkBox.append(stepBtns);
      impNodes.push(checkBox);
    } else if (importStep === 2) {
      const doneBox = el('div', 'pfCard ok');
      doneBox.append(
        el('strong', '', `导入完成（模拟）：${selectedImportSample?.fileName}`),
        el('small', 'secondary', '已更新本地演示摘要数量，并保留 pre-import 保护快照以便回滚。'),
        button('返回备份首页', 'tideMiniBtn accent', () => {
          selectedImportSample = null;
          importStep = 0;
          app.render();
        }),
      );
      impNodes.push(doneBox);
    }
    host.append(makeCard('分步导入校验流程', '选择文件 → 校验完整性 → 对比本地差异 → 确认影响 → 执行（取消与失败不改原数据）', impNodes));

    // 18.4 历史循环快照恢复（禁止单击即恢复！必须显示影响确认 + 活动会话拦截）
    const snapList = el('div', 'pfList');
    ds.snapshots.forEach((sn) => {
      snapList.append(makeRow({
        id: `pfSnapshotRow_${sn.id}`,
        icon: 'history',
        tone: sn.protected ? 'rehab' : '',
        title: `${sn.date} · ${sn.source}`,
        badge: sn.protected ? '受保护快照' : '自动快照',
        badgeTone: sn.protected ? 'rehab' : '',
        sub: `${sn.recordsTotal} 条记录 · ${app.formatSize(sn.sizeKb)} · ${sn.note}`,
        status: '查看恢复',
        onClick: () => openSnapshotRestoreSheet(app, sn),
      }));
    });
    host.append(makeCard(
      '本地循环备份快照',
      '点击快照仅打开影响确认弹窗，绝不单击立即覆盖；生产集成需补充恢复前自动保存保护',
      [snapList],
    ));

    // 19. 加密同步 AI 配置（独立能力）
    const enc = ds.encryptedAi;
    const encGrid = el('div', 'pfKvGrid');
    [
      ['远端密文状态', enc.hasRemoteCipher ? `存在云端加密包（${enc.lastUploadedAt}）` : '尚未上传'],
      ['本地流程状态', enc.decrypted ? '已解密并核对完成' : enc.downloaded ? '已下载待输入密码解密' : '未拉取'],
      ['包含范围', `${enc.payloadSummary.providersCount} 供应商、${enc.payloadSummary.taskOverridesCount} 任务路由、${enc.payloadSummary.templatesCount} 模板`],
    ].forEach(([k, v]) => {
      const c = el('div', 'pfKvCell');
      c.append(el('span', '', k), el('strong', '', v));
      encGrid.append(c);
    });

    let encPass = '';
    const encPassInp = el('input', 'tideInput');
    encPassInp.id = 'pfEncAiPassInp';
    encPassInp.type = 'password';
    encPassInp.autocomplete = 'new-password';
    encPassInp.placeholder = '输入加密/解密密码（默认遮蔽，不进日志；演示密码：tide-demo-2026）';
    encPassInp.addEventListener('input', () => { encPass = encPassInp.value; });

    const encMsg = el('p', 'note', '说明：AI 配置加密包可能包含 API 凭据，与普通健康数据备份严格分离。原型不实现新加密算法且不真实上传。');
    encMsg.id = 'pfEncAiStatusMsg';

    const encBtns = el('div', 'tideActions');
    const encUpBtn = button('模拟加密上传 AI 配置', 'tideMiniBtn', () => {
      if (!encPass.trim()) { notify('请先输入加密密码'); return; }
      encPass = '';
      encPassInp.value = ''; // 立即清空，不入日志或存储
      enc.hasRemoteCipher = true;
      enc.lastUploadedAt = `${app.state.today} 22:25`;
      encMsg.textContent = '已完成模拟 PBKDF2 + AES-GCM 加密并上传云端（密码未进入任何日志或存储）。';
      notify('已模拟上传加密 AI 配置');
    });
    encUpBtn.id = 'pfEncAiUploadBtn';

    const encDownBtn = button('模拟下载加密配置', 'tideMiniBtn', () => {
      enc.downloaded = true;
      enc.decrypted = false;
      app.render();
      notify('已下载加密包（当前仅为密文状态，需输入密码解密）');
    });
    encDownBtn.id = 'pfEncAiDownloadBtn';

    const encDecryptBtn = button('输入密码解密并核对恢复', 'tideMiniBtn solid', () => {
      if (!enc.downloaded) {
        enc.downloaded = true;
      }
      if (encPass !== enc.demoPasswordHint) {
        encPass = '';
        encPassInp.value = '';
        enc.decrypted = false;
        encMsg.textContent = '解密失败：密码错误（现有 AI 供应商与任务路由已完整保留，未受影响）。';
        encMsg.style.color = 'var(--stop)';
        notify('解密密码错误，保留当前 AI 配置');
        return;
      }
      encPass = '';
      encPassInp.value = '';
      enc.decrypted = true;
      const box = el('div', 'tideForm');
      box.append(
        sheet.note('解密成功（模拟）。以下配置将在您确认后恢复到当前 AI 设置中心：'),
        el('p', 'note', `• 将恢复 ${enc.payloadSummary.providersCount} 个供应商连接（含 Anthropic / OpenAI / Gemini）`),
        el('p', 'note', `• 将覆盖 ${enc.payloadSummary.taskOverridesCount} 项功能任务路由与 ${enc.payloadSummary.templatesCount} 套模板`),
      );
      const bActs = el('div', 'tideActions');
      bActs.append(
        button('取消恢复', 'tideMiniBtn', () => {
          enc.decrypted = false;
          sheet.dismiss('已取消应用加密配置，当前设置不变');
          app.render();
        }),
        button('确认应用恢复', 'tideMiniBtn solid', () => {
          sheet.dismiss('已模拟恢复加密 AI 配置');
          app.render();
        }),
      );
      box.append(bActs);
      sheet.present('核对受影响供应商与路由后恢复', box);
    });
    encDecryptBtn.id = 'pfEncAiDecryptBtn';

    encBtns.append(encUpBtn, encDownBtn, encDecryptBtn);
    host.append(makeCard(
      '加密同步 AI 配置',
      '独立于健康数据；明确区分下载、解密、应用三态，密码错误保留现有配置',
      [encGrid, encPassInp, encMsg, encBtns],
    ));

    return host;
  }

  function openExportPreviewSheet(app, kind) {
    const { el, button, sheet, notify } = app;
    const box = el('div', 'tideForm');
    if (kind === 'full-json') {
      const sample = JSON.stringify({
        schemaVersion: 3,
        exportedAt: new Date().toISOString(),
        isPrototypeMock: true,
        includedDomains: ['health.profile', 'weights', 'foodLogs', 'history', 'rehabWeekly', 'actions', 'routines', 'aiTemplates'],
        excludedForSafety: ['rawApiKeys', 'syncPasswords', 'voiceMp3Cache', 'unparsedTempAttachments'],
        counts: app.state.dataSync.summaryCounts,
      }, null, 2);
      box.append(
        sheet.note('完整备份支持 .json 与 .json.gz 两种格式，不含真实 API 密钥、同步密码与语音 MP3 缓存。'),
        el('pre', 'pfMonoBox', sample),
      );
    } else if (kind === 'diet-csv') {
      const csv = 'date,meal,name,grams,kcal,protein_g,carbs_g,fat_g\n2026-12-14,早餐,水煮蛋+全麦吐司,180,620,38.0,62.0,21.0\n2026-12-14,午餐,香煎鸡胸肉+糙米饭,380,820,70.0,88.0,16.0';
      box.append(sheet.note('饮食记录 CSV（仅包含饮食餐次与三大营养素，不混入训练日志）'), el('pre', 'pfMonoBox', csv));
    } else {
      const csv = 'date,sessionId,actionName,sets,reps,duration_sec,rpe,pain_score\n2026-12-14,sess-101,关节热身,2,0,120,2,1\n2026-12-14,sess-101,股四头肌等长收缩,2,10,240,2,1';
      box.append(sheet.note('训练记录 CSV（仅包含训练完成记录、RPE 与疼痛反馈，不混入饮食记录）'), el('pre', 'pfMonoBox', csv));
    }
    box.append(button('完成演示预览', 'tideMiniBtn solid', () => {
      sheet.dismiss(`已完成 ${kind} 导出预览`);
    }));
    sheet.present('导出内容预览', box);
  }

  function openSnapshotRestoreSheet(app, snap) {
    const { el, button, sheet, notify } = app;
    const box = el('div', 'tideForm');

    if (app.isSessionActive()) {
      const guard = el('div', 'pfCard danger');
      guard.append(
        el('strong', '', '运行时保护：活动训练会话进行中，禁止直接覆盖恢复整库'),
        el('p', 'note', '您当前有未结束的训练计时会话。请先返回训练页完成或安全结束本次训练，再执行历史快照恢复。'),
      );
      box.append(guard, button('返回训练页面先处理会话', 'tideMiniBtn accent', () => {
        sheet.dismiss();
        location.href = 'workout.html';
      }));
      sheet.present('恢复保护拦截', box);
      return;
    }

    const warn = el('div', 'pfCard warn');
    warn.append(
      el('strong', '', `准备恢复快照：${snap.date}（${snap.source}）`),
      el('small', 'secondary', `• 包含记录：${snap.recordsTotal} 条 · 体积 ${app.formatSize(snap.sizeKb)}`),
      el('small', 'secondary', `• 恢复影响：将覆盖当前数据，可能丢失 ${snap.date} 之后新录入的饮食、体重或训练记录！`),
      el('small', 'secondary', '• 安全增强需求标注：正式生产恢复前建议新增「自动保存 pre-restore 快照」保护。'),
    );
    const acts = el('div', 'tideActions');
    const cancelBtn = button('取消（保留现有数据）', 'tideMiniBtn', () => sheet.dismiss('已取消恢复，当前数据保持不变'));
    cancelBtn.id = 'pfSnapshotCancelBtn';
    const confirmBtn = button('确认覆盖并模拟恢复', 'tideMiniBtn danger', () => {
      app.state.dataSync.snapshots.unshift({
        id: `snap-prerestore-${Date.now()}`,
        date: `${app.state.today} 22:28`,
        source: 'pre-restore（恢复前安全保护示例）',
        protected: true,
        recordsTotal: Object.values(app.state.dataSync.summaryCounts).reduce((a, b) => a + b, 0),
        sizeKb: 845,
        note: '恢复前自动保护',
      });
      sheet.dismiss(`已模拟恢复至 ${snap.date} 快照`);
      app.render();
    });
    confirmBtn.id = 'pfSnapshotConfirmBtn';
    acts.append(cancelBtn, confirmBtn);
    box.append(warn, acts);
    sheet.present('历史快照恢复影响确认（18.4）', box);
  }

  /* ---------- 20.2–20.4 实验功能、应用信息与调试诊断 ---------- */
  function renderSystem(app) {
    const { el, button, makeCard, makeRow, makeTag, makeSwitch, makeFold, sheet, notify } = app;
    const exp = app.state.experiments;
    const info = app.state.appInfo;
    const host = el('div', 'pfSectionGroup');

    // 20.2 实验功能
    const expNodes = [];
    const miCard = el('div', 'pfCard inset');
    const miHead = el('div', 'pfCardHead');
    const miTitle = el('div', 'pfCardTitle');
    const miLine = el('div', 'pfRowTitleLine');
    miLine.append(el('strong', '', '小米体重秤蓝牙读取'), makeTag('实验功能', 'warn'));
    miTitle.append(miLine, el('small', '', exp.miScaleBle ? '已启用（仅限支持 Web Bluetooth 的浏览器，如 Chrome 桌面/Android）' : '未启用（当前不会显示设备已连接）'));
    const miSwitch = makeSwitch(exp.miScaleBle, '小米体重秤实验开关', (on) => {
      exp.miScaleBle = on;
      app.render();
      notify(on ? '已开启小米体重秤实验入口（不支持环境将提示手动录入）' : '已关闭小米体重秤实验开关');
    });
    miSwitch.id = 'pfExpMiScaleSwitch';
    miHead.append(miTitle, miSwitch);

    const bleSimRow = makeRow({
      title: '模拟浏览器不支持 Web Bluetooth（如 iOS Safari）',
      sub: exp.bluetoothSupported ? '当前模拟：浏览器支持蓝牙' : '当前模拟：不支持 Web Bluetooth（展示限制说明与手动替代）',
      trailingEl: makeSwitch(!exp.bluetoothSupported, '模拟不支持蓝牙', (unsupported) => {
        exp.bluetoothSupported = !unsupported;
        app.render();
      }),
    });

    const miStatusMsg = !exp.miScaleBle
      ? '状态：未启用 · 体重录入请使用手动录入'
      : !exp.bluetoothSupported
        ? '浏览器限制：当前浏览器不支持 Web Bluetooth，请改用 Records 手动录入体重。'
        : '已就绪（原型不建立真实蓝牙连接，可在 Records 体重抽屉演示读取）。';
    const goWeightBtn = button('前往 Records 体重录入入口 ↗', 'tideMiniBtn', () => {
      location.href = 'records.html?lens=weight';
    });
    miCard.append(miHead, bleSimRow, el('small', 'secondary', miStatusMsg), goWeightBtn);
    expNodes.push(miCard);

    const acpCard = el('div', 'pfCard inset');
    const acpHead = el('div', 'pfCardHead');
    const acpTitle = el('div', 'pfCardTitle');
    const acpLine = el('div', 'pfRowTitleLine');
    acpLine.append(el('strong', '', '远程 Antigravity ACP 代理'), makeTag('实验功能', 'warn'), makeTag(exp.acpEnabled ? '已启用' : '不可用', exp.acpEnabled ? 'ok' : 'danger'));
    acpTitle.append(acpLine, el('small', '', exp.acpEnabled ? '已开放 ACP 供应商配置入口（仅桌面/远程服务可用）' : '关闭时对应 ACP 模型标记不可用，Coach 不伪造可调用状态'));
    const acpSwitch = makeSwitch(exp.acpEnabled, '远程 ACP 实验开关', (on) => {
      exp.acpEnabled = on;
      const acpProv = app.state.ai.providers.find((p) => p.protocol === 'acp');
      if (acpProv) {
        acpProv.enabled = on;
        acpProv.lastVerifyMsg = on ? '实验开关已启用（需配置远端网关）' : '受实验功能开关控制（已关闭）';
      }
      app.render();
      notify(on ? '已开启远程 ACP 实验开关' : '已关闭远程 ACP（对应供应商与模型已标示不可用）');
    });
    acpSwitch.id = 'pfExpAcpSwitch';
    acpHead.append(acpTitle, acpSwitch);
    const goAcpBtn = button('查看 AI 供应商中的 ACP 配置入口', 'tideMiniBtn', () => app.navigate('ai-providers'));
    acpCard.append(acpHead, goAcpBtn);
    expNodes.push(acpCard);

    host.append(makeCard('实验功能（默认标明实验性质）', '原型不实际连接蓝牙设备，也不连接远程 Agent', expNodes));

    // 20.3 应用信息、PWA 与安全更新
    const pwaSel = el('select', 'tideSelect');
    pwaSel.id = 'pfPwaStateSelect';
    [['installable', '浏览器支持安装 · 尚未安装'], ['installed', '已作为 PWA 安装至桌面'], ['unsupported', '当前浏览器不支持安装提示']].forEach(([v, l]) => {
      const o = el('option', '', l);
      o.value = v;
      if (info.pwaInstallState === v) o.selected = true;
      pwaSel.append(o);
    });
    pwaSel.addEventListener('change', () => {
      info.pwaInstallState = pwaSel.value;
      app.render();
    });

    const appGrid = el('div', 'pfKvGrid');
    [
      ['生产参照版本', info.version],
      ['原型构建标识', info.prototypeBuild],
      ['缓存版本（隔离）', info.cacheName],
      ['PWA 安装状态', info.pwaInstallState === 'installed' ? '已安装独立运行' : info.pwaInstallState === 'installable' ? '支持安装 · 未安装' : '不支持'],
    ].forEach(([k, v]) => {
      const c = el('div', 'pfKvCell');
      c.append(el('span', '', k), el('strong', '', v));
      appGrid.append(c);
    });

    const updStatus = el('p', 'note',
      info.updateStatus === 'deferred'
        ? `发现新版本 ${info.latestVersionAvailable}，但因活动训练进行中，已按会话安全机制延迟更新（结束训练后再激活）。`
        : info.updateStatus === 'available'
          ? `发现模拟新版本 ${info.latestVersionAvailable}（原型绝不注册或替换生产 Service Worker）。`
          : info.updateStatus === 'latest'
            ? '模拟检查完成：当前已是最新参照版本。'
            : '点击「检查更新（模拟）」测试发现更新与活动训练期间延迟更新语义。',
    );
    updStatus.id = 'pfUpdateStatusMsg';

    const appBtns = el('div', 'tideActions');
    const checkUpdBtn = button('检查更新（模拟）', 'tideMiniBtn accent', () => {
      info.updateStatus = app.isSessionActive() ? 'deferred' : 'available';
      app.render();
      notify(app.isSessionActive() ? '活动训练进行中：已延迟应用更新以保护计时会话' : `检测到模拟更新 ${info.latestVersionAvailable}`);
    });
    checkUpdBtn.id = 'pfCheckUpdateBtn';

    const copyVerBtn = button('复制脱敏版本信息', 'tideMiniBtn', () => {
      const payload = `Rehab Tide Prototype (${info.prototypeBuild}) | Ref: ${info.version} | Cache: ${info.cacheName} | PWA: ${info.pwaInstallState} | Theme: ${window.TideStyle?.getState?.()?.cfg?.id || 'sage'}`;
      navigator.clipboard?.writeText?.(payload).catch(() => {});
      app._lastCopiedVersion = payload;
      notify('已复制版本信息（不含任何密钥或健康数据）');
    });
    copyVerBtn.id = 'pfCopyVersionBtn';

    appBtns.append(checkUpdBtn, copyVerBtn);
    const fPwa = el('label', 'tideField');
    fPwa.append(el('span', '', '模拟 PWA 安装状态切换'), pwaSel);
    host.append(makeCard('应用信息与 PWA 更新保护', '活动训练期间强制延迟重启激活，不注册真实 Service Worker', [appGrid, fPwa, updStatus, appBtns]));

    // 20.4 低频调试与脱敏诊断工具
    const sanitizedReport = JSON.stringify({
      generatedAt: new Date().toISOString(),
      prototypeBuild: info.prototypeBuild,
      refVersion: info.version,
      syncMode: app.state.dataSync.mode,
      syncHealth: app.state.dataSync.healthState,
      enabledProvidersCount: app.state.ai.providers.filter((p) => p.enabled && !p.archived).length,
      taskOverridesCount: Object.keys(app.state.ai.taskRoutes).length,
      activeExperiments: exp,
      redacted: true,
      note: '已强制脱敏：绝不输出 API Key、同步密码、真实健康档案详情或完整 AI 请求正文。',
    }, null, 2);

    const diagPre = el('pre', 'pfMonoBox', sanitizedReport);
    diagPre.id = 'pfSanitizedDiagOutput';
    const exportDiagBtn = button('复制脱敏诊断报告', 'tideMiniBtn', () => {
      navigator.clipboard?.writeText?.(sanitizedReport).catch(() => {});
      notify('已复制脱敏诊断报告');
    });
    exportDiagBtn.id = 'pfExportDiagBtn';

    host.append(makeFold('调试与诊断工具（低频高级区 · 默认脱敏）', [
      el('small', 'secondary', '诊断输出仅含结构计数与运行状态，绝不包含 API Key、密码或个人健康隐私。'),
      diagPre,
      exportDiagBtn,
    ], false));

    return host;
  }

  window.ProfileData = { renderSync, renderBackup, renderSystem };
})();
