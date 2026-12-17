import { serviceKit } from './tide-services.js';

export function mountBackup({ host, content, jump }) {
    const kit = serviceKit(host);
    const { box, el, button, actions, card, grid, note, row, tag, bindSecrets, dispose } = kit;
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
        load.disabled = true;
        ringState.textContent = '正在读取…';
        try {
            const list = await owner.listRingSnapshots();
            if (!mounted) return;
            ringState.textContent = list.length ? '' : '本机还没有备份快照。';
            snapshots.replaceChildren(...list.map(item => {
                const date = new Date(item.createdAt);
                const title = Number.isNaN(date.getTime()) ? '日期未知' : date.toLocaleString('zh-CN');
                const sub = Math.round(Number(item.size || 0) / 1024) + ' KB · ' + (item.source === 'manual' ? '手动快照' : '自动快照');
                const n = row(title, sub, 'history', 'rehab', tag('查看影响'), 'pfSnapshotRow_' + item.id);
                n.onclick = () => { void preview(() => owner.inspectRingSnapshot(item.id), n); };
                return n;
            }));
        } catch {
            if (mounted) ringState.textContent = '无法读取本机快照。';
        } finally { load.disabled = false; }
    });
    function output(plan) {
        const pairs = [['训练记录', 'history'], ['每日计划', 'dailyPlans'], ['饮食', 'food'],
            ['运动', 'exercise'], ['体重', 'weight'], ['AI 记录', 'advice']];
        const risks = [
            plan.checksumStatus !== 'verified' && '该备份没有可验证的校验和。',
            plan.schemaRisk && '备份格式版本比当前应用新。',
            plan.countRisks?.length > 0 && '备份记录数量比本机少；覆盖可能导致数据缺失。',
            plan.newerSessionRisk && '本机保存了比备份更晚的训练记录。'
        ].filter(Boolean);
        const stats = grid(pairs.map(([label, key]) => [label, '备份 ' + (plan.remoteCounts?.[key] ?? '—') + ' · 本机 ' + (plan.localCounts?.[key] ?? '—')]));
        const finish = card('第 2 步：摘要与差异对比', plan.checksumStatus === 'verified' ? '校验和匹配。' : '仅查看可读取的摘要。', stats,
            ...risks.map(text => note(text)),
            note('当前版本暂停覆盖导入和恢复。原数据未更改。'));
        finish.classList.add(risks.length ? 'warn' : 'ok');
        return finish;
    }
    async function preview(work, trigger) {
        const ticket = ++generation;
        const ring = trigger !== choose;
        const frame = box('pfSectionGroup', note('正在校验备份，不会修改当前数据。'));
        const close = ring ? kit.sheet(trigger, '快照恢复影响预检', frame) : null;
        if (!ring) {
            outcome.replaceChildren(frame);
            controls.replaceChildren(cancel);
        }
        try {
            const { plan } = await work();
            if (!mounted || ticket !== generation || !frame.isConnected) return;
            frame.replaceChildren(output(plan));
        } catch {
            if (!mounted || ticket !== generation || !frame.isConnected) return;
            const bad = card('校验失败 · 已阻止导入', '未能验证备份文件。现有数据没有改动。');
            bad.classList.add('danger');
            frame.replaceChildren(bad);
        }
        if (close && frame.isConnected) frame.append(actions(act('', '返回快照列表', close)));
    }
    reader.onchange = () => {
        const file = reader.files?.[0];
        reader.value = '';
        if (file) void preview(async () => owner.inspectBackupText(await owner.readBackupFileText(file), file.name), choose);
    };
    const encryptedStatus = note('');
    function updateCipherNote() {
        if (!mounted) return;
        const available = !!(db.aiCipher?.payload || db.encryptedAi);
        encryptedStatus.textContent = available ? '本机有加密配置副本。远端状态未知，不会自动拉取。' : '本机没有加密配置副本。';
        dec.disabled = !available;
    }
    const enc = act('pfEncAiUploadBtn', '加密并存入同步数据', async () => {
        if (!host.confirm('AI 加密包可包含供应商、API 凭据和模型路由。确认后仅使用现有加密和同步设置。继续？')) return;
        await host.ai?.exportToSync?.();
        updateCipherNote();
    });
    const dec = act('pfEncAiDecryptBtn', '解密并核对应用影响', async () => {
        if (!host.confirm('解密成功后将替换现有供应商、模型路由及包内检索配置。取消将保留原设置。继续？')) return;
        await host.ai?.importFromSync?.();
        updateCipherNote();
    }, 'solid');
    const page = box('pfSectionGroup',
        card('本地数据摘要与安全导出', '健康数据备份不包含 API 密钥明文、语音缓存或临时附件。', summary,
            actions(act('pfExportFullBtn', '导出完整备份 (.json / .json.gz)', () => owner.exportData(), 'solid'),
                act('pfExportDietCsvBtn', '导出饮食 CSV', () => owner.exportCSV('food')),
                act('pfExportTrainingCsvBtn', '导出运动 CSV', () => owner.exportCSV('exercise')))),
        card('分步导入校验流程', '选择文件 → 校验完整性 → 对比本地差异 → 检查影响。', controls, reader, outcome),
        card('本地循环备份快照', '选择快照只检查完整性、范围与影响，不会覆盖现有记录。', actions(load), ringState, snapshots),
        card('加密同步 AI 配置', '独立于健康数据；不自动上传或下载。解密失败时保留现有配置。',
            encryptedStatus, kit.input('aiEncryptPass', '加密密码（默认遮蔽）', true),
            kit.input('aiDecryptPass', '解密密码（默认遮蔽）', true), actions(enc, dec)),
        actions(act('', '返回数据同步设置', () => jump('sync'))));
    Object.assign(page.dataset, { profileService: 'backup', profileBackup: '', tidePane: 'backup' });
    content.replaceChildren(page);
    bindSecrets(page);
    updateCipherNote();
    return () => {
        mounted = false;
        ++generation;
        reader.value = '';
        for (const n of page.querySelectorAll('#aiEncryptPass, #aiDecryptPass')) n.value = '';
        dispose();
    };
}
