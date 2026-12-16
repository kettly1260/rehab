// @ts-nocheck
// Injected only by an isolated test, after entering the real Profile screen.
import { readBackupEnvelope } from '../../backup-import-pure.js';
import { readBackupRecovery, replaceBackupRecovery } from '../../storage/backup-recovery.js';

export async function mountProfileRestorePilot() {
    const input = document.getElementById('backupImportInput');
    const key = 'isolated-profile-recovery';
    const db = await new Promise((resolve, reject) => {
        const open = indexedDB.open('rehab-sol-isolated-profile-test', 4);
        open.onupgradeneeded = () => {
            const isolated = open.result;
            isolated.createObjectStore('kv');
            isolated.createObjectStore('history', { keyPath: 'id' });
            isolated.createObjectStore('ai_messages', { keyPath: 'id' });
        };
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
    });
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    status.className = 'food-ai-status';
    input.after(status);
    input.removeAttribute('onchange');
    let generation = 0;
    const read = () => readBackupRecovery(db, key);
    input.addEventListener('change', async () => {
        const file = input.files?.[0];
        if (!file) return;
        const current = ++generation;
        const finish = (message) => { if (status.isConnected && generation === current) status.textContent = message; };
        input.value = '';
        try {
            const text = await window.backup.readBackupFileText(file);
            const { plan } = await window.backup.inspectBackupText(text);
            const { db: snapshot } = readBackupEnvelope(JSON.parse(text));
            if (plan.schemaRisk) return finish('备份格式比当前应用新，未恢复');
            const before = await read();
            if (current !== generation || !status.isConnected) return;
            let requested = false;
            await window.data._openModal({
                title: '隔离恢复确认',
                bodyHtml: `<p>仅恢复到空白测试环境，不改原备份或同步设置。</p><p>备份含 ${plan.remoteCounts.history} 条训练记录。</p>`,
                actionsHtml: '<button class="md-btn" type="button" data-modal-close>取消</button><button class="md-btn md-btn-filled" type="button" data-sol-apply>确认隔离恢复</button>',
                onClose: () => { if (!requested) finish('已取消，未改动测试数据'); },
                onMount(modal, close) {
                    const apply = modal.querySelector('[data-sol-apply]');
                    apply.addEventListener('click', async () => {
                        if (requested || !apply.isConnected || generation !== current) return;
                        requested = true;
                        apply.disabled = true;
                        try {
                            const result = await replaceBackupRecovery(db, key, snapshot, before.revision);
                            finish(result.ok ? '隔离恢复已完成' : '隔离恢复失败，原测试数据未更改');
                        } catch {
                            finish('隔离恢复失败，原测试数据未更改');
                        } finally {
                            if (apply.isConnected) close();
                        }
                    });
                }
            });
        } catch {
            finish('备份检查未通过，原测试数据未更改');
        }
    });
    return { read };
}
