import { serviceKit } from './tide-services.js';
import { currentRestoreAiCipher, currentSyncAiCipher, sameRestoreAiCipher } from '../../../storage/local-backup-ai.js';

export function mountBackup({ host, content, jump }) {
    const kit = serviceKit(host);
    const { box, el, button, actions, card, grid, note, row, tag, bindSecrets, listen, dispose } = kit;
    const owner = host.backup;
    const db = host.data.db;
    const counts = owner.backupCounts(db);
    const summary = grid([
        ['动作库 / 方案库', counts.actions + ' 动作 · ' + counts.routines + ' 方案'],
        ['训练历史 / 每日计划', counts.history + ' 次训练 · ' + counts.dailyPlans + ' 天计划'],
        ['饮食 / 手动运动 / 体重', counts.food + ' 条饮食 · ' + counts.exercise + ' 运动 · ' + counts.weight + ' 体重'],
        ['康复周处方 / AI 对话', counts.rehabWeekly + ' 版处方 · ' + counts.advice + ' 条对话']
    ]);
    const act = (id, label, run, tone = '') => {
        const n = button(id, label, tone);
        n.onclick = run;
        return n;
    };
    let generation = 0;
    let mounted = true;
    let restoring = false;
    const outcome = box('pfSectionGroup');
    outcome.setAttribute('aria-live', 'polite');
    const controls = box('tideActions');
    const reader = el('input', 'hidden');
    Object.assign(reader, { id: 'backupImportInput', type: 'file', accept: '.json,.json.gz,.gz,application/json,application/gzip,application/x-gzip', hidden: true });
    const choose = act('pfImportPickBtn', '选择备份文件', () => reader.click(), 'solid');
    const cancel = act('pfImportCancelBtn', '取消检查（保留当前数据）', () => {
        ++generation;
        reader.value = '';
        outcome.replaceChildren();
        controls.replaceChildren(choose);
        choose.focus({ preventScroll: true });
    });
    controls.append(choose);
    const snapshots = box('pfList');
    const ringState = note('按需读取本机快照列表。');
    const load = act('pfBackupRefreshRingBtn', '读取本机快照', async () => {
        if (restoring) return;
        load.disabled = true;
        ringState.textContent = '正在读取…';
        try {
            const list = await owner.listRingSnapshots();
            if (!mounted) return;
            ringState.textContent = list.length ? '' : '本机还没有备份快照。';
            snapshots.replaceChildren(...list.map(item => {
                const date = new Date(item.createdAt);
                const title = Number.isNaN(date.getTime()) ? '日期未知' : date.toLocaleString('zh-CN');
                const source = item.source === 'pre-import' ? '恢复前回退快照' : item.source === 'manual' ? '手动快照' : '自动快照';
                const sub = Math.round(Number(item.size || 0) / 1024) + ' KB · ' + source;
                const n = row(title, sub, 'history', 'rehab', tag('查看影响'), 'pfSnapshotRow_' + item.id);
                n.onclick = () => { void preview(() => owner.inspectRingSnapshot(item.id), n, item); };
                return n;
            }));
        } catch {
            if (mounted) ringState.textContent = '无法读取本机快照。';
        } finally { load.disabled = false; }
    });
    const backupAiNotice = (status, applied = false) => ({
        restored: applied ? '敏感配置加密包已保存到本机。重新加载后可用原密码解密，未自动解密或同步。'
            : '备份内含敏感配置加密包，将随备份保存在本机，之后可用原密码解密。',
        'already-local': '这份敏感配置加密包已在本机，无需重复导入。',
        'kept-local': '本机已有不同的敏感配置加密包、同步删除记录或异常数据。保留本机状态，不导入备份中的包。',
        deleted: '备份中的敏感配置加密包已标记删除，不会恢复。',
        invalid: '备份中的敏感配置加密包格式无效，将跳过加密包。',
        conflict: '备份内两份敏感配置加密包不一致，将跳过加密包。'
    })[status] || '';
    function output(plan, canRestore) {
        const pairs = [['训练记录', 'history'], ['每日计划', 'dailyPlans'], ['训练草稿', 'workoutDrafts'],
            ['动作库', 'actions'], ['方案库', 'routines'], ['饮食', 'food'], ['运动', 'exercise'], ['体重', 'weight'],
            ['康复周处方', 'rehabWeekly'], ['处方动作', 'prescriptionActions'], ['AI 对话', 'advice']];
        const risks = [
            plan.checksumStatus !== 'verified' && '该备份没有可验证的校验和。',
            plan.schemaRisk && '备份格式版本比当前应用新。',
            plan.countRisks?.length > 0 && '备份记录数量比本机少；覆盖可能导致数据缺失。',
            plan.newerSessionRisk && '本机保存了比备份更晚的训练记录。'
        ].filter(Boolean);
        const stats = grid(pairs.map(([label, key]) => [label, '备份 ' + (plan.remoteCounts?.[key] ?? '—') + ' · 本机 ' + (plan.localCounts?.[key] ?? '—')]));
        const finish = card('第 2 步：摘要与差异对比', plan.checksumStatus === 'verified' ? '校验和匹配。' : '仅查看可读取的摘要。', stats,
            ...risks.map(text => note(text)),
            note(canRestore ? '请选择恢复方式。确认前不会改动本机数据。'
                : plan.schemaRisk ? '请升级应用后再恢复。原数据未更改。' : '当前版本暂停覆盖导入和恢复。原数据未更改。'));
        const aiNotice = canRestore && backupAiNotice(plan.aiBackupStatus);
        if (aiNotice) finish.append(note(aiNotice));
        if (canRestore && !plan.canReplace) finish.append(note('备份不完整，仅可合并。'));
        finish.classList.add(risks.length ? 'warn' : 'ok');
        return finish;
    }
    function ringHeading(frame, label) {
        const dialog = frame.closest('dialog');
        if (dialog) {
            dialog.setAttribute('aria-label', label);
            dialog.querySelector('.pfServiceHead h2').textContent = label;
        }
    }
    function restoreFailure(error) {
        const reason = String(error?.message || '');
        if (reason.includes('进行中的训练或同步')) return '请先结束正在进行的训练或同步，再重试。';
        if (error?.code === 'RESTORE_TRAINING_ACTIVE') return '有一场训练正在进行或暂停，请先结束训练再重试。';
        if (error?.code === 'RESTORE_SYNC_ACTIVE') return '本机正在同步或检查连接，请等它完成后再重试。';
        if (reason.includes('已有备份正在恢复')) return '已有备份正在恢复，请等待完成。';
        if (error?.code === 'RESTORE_STALE_TAB' || /另一页|发生了变化|未能安全启用|预检已失效|正在变更/.test(reason)) {
            return '本机数据可能已变更，请关闭其他标签页，重新加载并校验后再试。';
        }
        if (reason.includes('本机数据库尚未就绪')) return '本机数据库尚未就绪，请重新打开应用后重试。';
        if (reason.includes('未能核实训练状态')) return '未能核实训练状态，未恢复备份。请重新打开应用后重试。';
        if (reason.includes('较新版本')) return '请升级应用后再恢复。';
        return '请重新选择备份并核对本机数据后再试。';
    }
    function confirmRestore(trigger, frame, ticket, label, mode, unchecked, apply, closeRing, renderPreview) {
        if (restoring || ticket !== generation || !frame.isConnected) return;
        const replace = mode === 'replace';
        const back = act('', '返回预检', () => {
            if (closeRing) {
                renderPreview();
                frame.querySelector('#pfRingRestore' + (replace ? 'Replace' : 'Merge') + 'Btn')?.focus();
            } else close();
        });
        const message = card('确认' + label, '只写入本机，不会自动同步。',
            note(replace ? '将恢复备份中的记录及明确包含的可迁移设置。备份中没有的记录将移出当前数据；未包含的设置及本机凭据、导入授权、浏览状态保持不变。覆盖前会保存回退快照。'
                : '会补充备份中的记录并合并同一条记录的新版本；本机独有记录不会被删除。本机已有的普通设置优先，旧有版本化健康资料按时间合并。'));
        if (unchecked) message.append(note('此旧备份没有校验和，请确认文件可信。'));
        message.append(actions(back, act('pfConfirmLocalRestoreBtn', '确认' + label, async () => {
            if (!mounted || restoring || ticket !== generation || !frame.isConnected || !message.isConnected) return;
            restoring = true;
            controls.replaceChildren();
            close();
            outcome.replaceChildren(note('正在恢复到本机，请勿关闭页面。'));
            outcome.scrollIntoView({ block: 'nearest' });
            try {
                const result = await apply(mode);
                if (!mounted) return;
                const reload = act('pfRestoreReloadBtn', '重新加载', () => host.location.reload(), 'solid');
                const aiNotice = backupAiNotice(result?.aiBackupStatus, true);
                outcome.replaceChildren(card('已完成本机' + (replace ? '覆盖' : '合并'), '重新加载后使用恢复的数据。',
                    ...(aiNotice ? [note(aiNotice)] : []), actions(reload)));
                reload.focus({ preventScroll: true });
            } catch (error) {
                if (!mounted) return;
                restoring = false;
                const failure = card('恢复未完成', restoreFailure(error));
                if (error?.code === 'RESTORE_STALE_TAB') {
                    failure.append(actions(act('pfRestoreRefreshBtn', '重新加载后再试', () => host.location.reload(), 'solid')));
                }
                outcome.replaceChildren(failure);
                controls.replaceChildren(choose);
                choose.focus({ preventScroll: true });
            }
        }, 'solid')));
        const close = closeRing || kit.sheet(trigger, '确认' + label, message);
        if (closeRing) {
            ringHeading(frame, '确认' + label);
            frame.replaceChildren(message);
        }
        back.focus({ preventScroll: true });
    }
    async function preview(work, trigger, source) {
        if (restoring) return;
        const ticket = ++generation;
        const ring = trigger !== choose;
        const frame = box('pfSectionGroup', note('正在校验备份，不会修改当前数据。'));
        const close = ring ? kit.sheet(trigger, '快照恢复影响预检', frame) : null;
        if (ring) {
            outcome.replaceChildren();
            controls.replaceChildren(choose);
        } else {
            outcome.replaceChildren(frame);
            controls.replaceChildren(cancel);
        }
        try {
            const { plan } = await work();
            if (!mounted || ticket !== generation || !frame.isConnected) return;
            const apply = ring
                ? (typeof owner.applyRingRestore === 'function' && (mode => owner.applyRingRestore(source.id, mode)))
                : (typeof owner.applyLocalRestore === 'function' && (mode => owner.applyLocalRestore(source, mode)));
            const canRestore = !!apply && !plan.schemaRisk;
            const renderPreview = () => {
                if (close) ringHeading(frame, '快照恢复影响预检');
                frame.replaceChildren(output(plan, canRestore));
                if (canRestore) {
                    const modeButton = (suffix, label, mode) => {
                        const control = act('pf' + (ring ? 'Ring' : '') + 'Restore' + suffix + 'Btn', label,
                            () => confirmRestore(control, frame, ticket, label, mode, plan.checksumStatus !== 'verified', apply, close, renderPreview),
                            mode === 'merge' ? 'solid' : '');
                        return control;
                    };
                    frame.append(actions(modeButton('Merge', '合并到本机', 'merge'),
                        ...(plan.canReplace ? [modeButton('Replace', '覆盖本机记录', 'replace')] : [])));
                }
                if (close) frame.append(actions(act('', '返回快照列表', close)));
            };
            renderPreview();
        } catch {
            if (!mounted || ticket !== generation || !frame.isConnected) return;
            const bad = card('校验失败 · 已阻止导入', '未能验证备份文件。现有数据没有改动。');
            bad.classList.add('danger');
            frame.replaceChildren(bad);
            if (close) frame.append(actions(act('', '返回快照列表', close)));
        }
    }
    reader.onchange = () => {
        const file = reader.files?.[0];
        reader.value = '';
        if (file) void preview(async () => owner.inspectBackupText(await owner.readBackupFileText(file), file.name), choose, file);
    };
    const encryptedStatus = note('');
    encryptedStatus.id = 'pfEncAiStatus';
    encryptedStatus.setAttribute('role', 'status');
    const cipherResult = note('');
    cipherResult.id = 'pfEncAiResult';
    cipherResult.setAttribute('role', 'status');
    const viewAi = act('pfEncAiViewBtn', '查看供应商与模型缓存', () => jump('ai-providers'));
    let cipherBusy = false;
    let pendingCipherAction = '';
    const secure = Boolean(host.crypto?.subtle);
    let selectedCipher = null;
    let confirmedCipher = null;
    let confirmedPreview = null;
    let cipherPoll = 0;
    let cipherLookupFailed = false;
    async function refreshCipher() {
        const ticket = ++cipherPoll;
        try {
            const found = await currentRestoreAiCipher(host);
            if (!mounted || ticket !== cipherPoll) return;
            selectedCipher = found;
            cipherLookupFailed = false;
        } catch {
            if (!mounted || ticket !== cipherPoll) return;
            selectedCipher = null;
            cipherLookupFailed = true;
        }
        updateCipherNote();
    }
    const decryptField = kit.input('aiDecryptPass', '解密密码（默认遮蔽）', true);
    const encryptField = kit.input('aiEncryptPass', '加密密码（默认遮蔽）', true);
    const decryptInput = decryptField.querySelector('input');
    const encryptInput = encryptField.querySelector('input');
    const confirmText = note('');
    confirmText.id = 'pfEncAiConfirmText';
    const confirmCipher = box('pfSectionGroup', confirmText);
    confirmCipher.setAttribute('role', 'group');
    confirmCipher.setAttribute('aria-labelledby', confirmText.id);
    confirmCipher.hidden = true;

    function updateCipherNote() {
        if (!mounted) return;
        const hasCipher = Boolean(selectedCipher);
        const status = !secure ? '当前地址不支持安全解密或加密。请使用可信 HTTPS 地址。'
            : hasCipher ? (selectedCipher.source === 'backup'
                ? '本机有随备份恢复的敏感配置加密包，确认后用原密码解密。'
                : '本机有敏感配置加密包，确认解密后才会应用。')
                : cipherLookupFailed ? '暂时无法检查本机敏感配置加密包。请重新打开此页。'
                : '本机没有敏感配置加密包，暂不能解密。可导入含加密包的备份，或同步已有加密包。';
        if (encryptedStatus.textContent !== status) encryptedStatus.textContent = status;
        dec.disabled = !secure || !hasCipher || cipherBusy || !!pendingCipherAction;
        enc.disabled = !secure || cipherBusy || !!pendingCipherAction;
        // Missing ciphertext limits decryption, not focus or typing in its field.
        for (const input of [encryptInput, decryptInput]) {
            input.disabled = !secure || cipherBusy;
            input.nextElementSibling.disabled = input.disabled;
        }
    }

    function cipherInput(kind) { return kind === 'encrypt' ? encryptInput : decryptInput; }
    function checkPassword(kind) {
        const input = cipherInput(kind);
        if (kind === 'encrypt' ? input.value.length < 4 : !input.value) {
            cipherResult.textContent = kind === 'encrypt' ? '请输入至少 4 位的加密密码。' : '请输入解密密码。';
            input.focus();
            return false;
        }
        return true;
    }

    function showCipherFailure(reason) {
        const reasons = {
            'cipher-changed': '本机敏感配置加密包已变化。当前配置未改动，请重新确认。',
            'bad-cipher': '解密失败：密码不匹配或加密包无效。当前配置未改动。',
            'missing-cipher': '未找到本机敏感配置加密包。当前配置未改动。',
            'missing-password': '请检查密码后重试。',
            'voice-conflict': '加密包与本机存在同 ID 但内容不同的音源。已保留本机配置，请先手动核对音源再恢复。',
            'voice-invalid': '含无效或不支持的音源格式，请先核对音源配置；当前配置未改动。',
            'partial-storage': '部分配置可能已保存，但无法确认全部完成。请刷新核对供应商、搜索和音源，勿直接重复恢复。',
            insecure: '当前地址不支持安全加密或解密。',
            stale: '请关闭其他标签页并重新加载后再试。当前配置未改动。',
            busy: '另一次敏感配置操作正在进行，请稍后重试。'
        };
        cipherResult.textContent = reasons[reason] || '未能确认配置已完整保存。请先查看当前配置，再决定是否重试。';
    }
    async function askCipher(kind) {
        if (!secure || !mounted || cipherBusy || pendingCipherAction || (kind === 'decrypt' && !selectedCipher) || !checkPassword(kind)) return;
        // Read and validate the authenticated payload before asking for the
        // existing single apply confirmation. Only counts reach the preview.
        const synced = kind === 'decrypt' && currentSyncAiCipher(host.data.db);
        if (synced) selectedCipher = { source: 'sync', cipher: synced };
        confirmedCipher = kind === 'decrypt' ? selectedCipher : null;
        confirmedPreview = null;
        cipherResult.textContent = '';
        if (kind === 'decrypt') {
            cipherBusy = true;
            cipherResult.textContent = '正在本机解密并核对配置…';
            updateCipherNote();
            const password = decryptInput.value;
            decryptInput.value = '';
            decryptInput.type = 'password';
            decryptInput.nextElementSibling.setAttribute('aria-pressed','false');
            try {
                const ai = host.data._aiRuntimeReady ? host.ai : await host.data.ensureAiRuntime();
                if (!mounted) return;
                const preview = await ai.previewFromSync(password,confirmedCipher);
                if (!mounted) return;
                if (!preview.ok) {
                    confirmedCipher=null;
                    showCipherFailure(preview.reason);
                    return;
                }
                confirmedPreview=preview.token;
                confirmText.textContent = '即将恢复 ' + preview.profiles + ' 个供应商；'
                    + (preview.searchProviders===null?'保留本机联网搜索配置；':'联网搜索 ' + preview.searchProviders + ' 项；')
                    + (preview.voiceEngines===null?'旧加密包不包含音源，保留本机音源。':'合并 ' + preview.voiceEngines + ' 个音源，保留本机其他音源；同 ID 冲突不覆盖。');
                cipherResult.textContent='';
            } catch { if(mounted)showCipherFailure('storage');return; }
            finally {cipherBusy=false;updateCipherNote();}
        } else confirmText.textContent = '加密包包含供应商及 API 凭据、模型路由、联网搜索配置和音源（含认证 Header/Cookie）。其他业务数据和同步连接凭据不在此加密入口内。确认后使用现有加密和同步设置。';
        pendingCipherAction=kind;
        confirmApply.textContent=kind==='encrypt'?'确认加密':'确认恢复';
        confirmCipher.hidden=false;
        updateCipherNote();
        confirmCancel.focus();
    }

    const enc = button('pfEncAiUploadBtn', '加密并存入同步数据');
    const dec = button('pfEncAiDecryptBtn', '解密预览并恢复敏感配置', 'solid');
    function closeCipherConfirmation() {
        const kind = pendingCipherAction;
        pendingCipherAction = '';
        confirmCipher.hidden = true;
        return kind;
    }

    const confirmCancel = act('pfEncAiCancelBtn', '取消', () => {
        const kind = closeCipherConfirmation();
        confirmedCipher = null;
        confirmedPreview = null;
        if (!kind) return;
        const input = cipherInput(kind);
        input.value = '';
        input.type = 'password';
        input.nextElementSibling.setAttribute('aria-pressed', 'false');
        cipherResult.textContent = '已取消，未改动当前配置。';
        updateCipherNote();
        input.focus();
    });
    const confirmApply = act('pfEncAiConfirmBtn', '确认', async () => {
        const kind = closeCipherConfirmation();
        const expected = confirmedCipher;
        const preview = confirmedPreview;
        confirmedCipher = null;
        confirmedPreview = null;
        if (!kind || !secure || !mounted || cipherBusy || (kind==='encrypt'?!checkPassword(kind):!preview)) {
            updateCipherNote();
            return;
        }
        const input = cipherInput(kind);
        const password = input.value;
        input.value = '';
        input.type = 'password';
        input.nextElementSibling.setAttribute('aria-pressed', 'false');
        if (kind === 'decrypt' && !sameRestoreAiCipher(expected, selectedCipher)) {
            cipherResult.textContent = '本机敏感配置加密包已变化。请重新输入密码并确认。';
            updateCipherNote();
            return;
        }
        cipherBusy = true;
        cipherResult.textContent = kind === 'encrypt' ? '正在本机加密…' : '正在解密并恢复到本机…';
        updateCipherNote();
        try {
            const ai = host.data._aiRuntimeReady ? host.ai : await host.data.ensureAiRuntime();
            if (!mounted) return;
            const result = await (kind === 'encrypt' ? ai.exportToSync(password) : ai.importFromSync(password, expected, preview));
            if (!mounted) return;
            if (result.ok) {
                const details = result.profiles + ' 个供应商'
                    + (result.searchProviders===null?'':'、' + Number(result.searchProviders || 0) + ' 个搜索服务')
                    + (result.voiceEngines===null?'':'、' + Number(result.voiceEngines || 0) + ' 个音源');
                cipherResult.textContent = kind === 'encrypt'
                    ? '敏感配置已加密并保存到本机：' + details + '。此提示不代表已上传。'
                    : '敏感配置已恢复到本机：' + details + '。未自动测试连接。';
            } else showCipherFailure(result.reason);
        } catch {
            if (mounted) cipherResult.textContent = '未能读取 AI 配置模块，请重新加载后重试。';
        } finally {
            cipherBusy = false;
            updateCipherNote();
            void refreshCipher();
        }
    }, 'solid');
    confirmCipher.append(actions(confirmCancel, confirmApply));
    function cipherForm(input, field, submit, kind) {
        const form = el('form', 'tideForm', field, actions(submit));
        form.noValidate = true;
        input.setAttribute('aria-describedby', encryptedStatus.id + ' ' + cipherResult.id);
        submit.type = 'submit';
        listen(form, 'submit', event => {
            event.preventDefault();
            askCipher(kind);
        });
        return form;
    }
    listen(confirmCipher, 'keydown', event => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        confirmCancel.click();
    });
    listen(host, 'focus', refreshCipher);
    listen(host, 'pageshow', refreshCipher);
    listen(host, 'profile:updated', refreshCipher);
    const page = box('pfSectionGroup',
        card('本地数据摘要与安全导出', '普通备份不含 API 密钥或认证音源明文。含凭据配置仅保留本机，请先重新生成敏感配置加密包，才能迁移其中支持的最新配置。', summary,
            actions(act('pfExportFullBtn', '导出完整备份 (.json / .json.gz)', () => owner.exportData(), 'solid'),
                act('pfExportDietCsvBtn', '导出饮食 CSV', () => owner.exportCSV('food')),
                act('pfExportTrainingCsvBtn', '导出运动 CSV', () => owner.exportCSV('exercise')))),
        card('分步导入校验流程', '选择文件 → 校验并核对差异 → 选择恢复方式 → 确认写入。', controls, reader, outcome),
        card('本地循环备份快照', '打开快照先核对范围和影响，确认前不会改动现有记录。', actions(load), ringState, snapshots),
        card('敏感配置加密备份', '涵盖 AI 供应商、联网搜索与音源；使用同一密码、现有加密和同步方式。设备同步凭据不在内。',
            encryptedStatus, cipherForm(encryptInput, encryptField, enc, 'encrypt'),
            cipherForm(decryptInput, decryptField, dec, 'decrypt'), confirmCipher, cipherResult, actions(viewAi)),
        actions(act('', '返回数据同步设置', () => jump('sync'))));
    Object.assign(page.dataset, { profileService: 'backup', profileBackup: '', tidePane: 'backup' });
    content.replaceChildren(page);
    bindSecrets(page);
    updateCipherNote();
    void refreshCipher();
    return () => {
        mounted = false;
        ++generation;
        reader.value = '';
        for (const n of page.querySelectorAll('#aiEncryptPass, #aiDecryptPass')) n.value = '';
        dispose();
    };
}
