// @ts-nocheck
import { readBackupEnvelope } from '../../backup-import-pure.js';
import { readBackupRecovery, replaceBackupRecovery } from '../../storage/backup-recovery.js';

const appKey = 'synthetic-sol-backup';
const original = {
    schemaVersion: 2, history: [{ id: 'original-h', duration: 11 }],
    health: { weeklyGoalSessions: 3, aiAdviceChat: [{ id: 'original-a' }] }
};
const status = document.querySelector('[role="status"]');
const input = document.querySelector('input[type="file"]');
const apply = document.querySelector('[data-apply]');
let staged = null;
let baseline = null;

function abortAfterFirstAdviceWrite(db) {
    return { transaction(...args) {
        const tx = db.transaction(...args);
        const realStore = tx.objectStore.bind(tx);
        const last = realStore('ai_messages');
        const add = last.add.bind(last);
        last.add = (...values) => {
            const added = add(...values);
            added.onsuccess = () => tx.abort();
            return added;
        };
        tx.objectStore = (name) => name === 'ai_messages' ? last : realStore(name);
        return tx;
    } };
}

const db = await window.storageIdb.open();
window.snapshot = () => readBackupRecovery(db, appKey);
const adapter = window.storageMigrate.createIdbAdapter({ dbKey: appKey });
window.ordinaryRead = () => adapter.read(appKey);
window.ordinaryWrite = async () => {
    try { await adapter.write(appKey, original); return true; }
    catch { return false; }
};
window.simulateOldCollectionWrite = async () => {
    const tx = db.transaction(['history'], 'readwrite');
    const done = new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
    });
    tx.objectStore('history').put({ id: 'unfenced-old-history' });
    await done;
};
window.migrateWithoutReplaying = () => window.storageMigrate.migrateLocalToIdb({
    dbKey: appKey, cfgKey: 'synthetic.cfg', storageVersionKey: 'synthetic.version', migrationFailedKey: 'synthetic.failed'
}, window.storageMigrate.createLocalAdapter({ dbKey: appKey }));
window.seed = async () => {
    localStorage.setItem(appKey + ':legacy-full', JSON.stringify({
        history: [{ id: 'old-1' }, { id: 'old-2' }, { id: 'old-3' }],
        health: { weeklyGoalSessions: 9, aiAdviceChat: [{ id: 'old-a' }, { id: 'old-b' }] }
    }));
    return replaceBackupRecovery(db, appKey, original, 0);
};
window.staleWrite = () => replaceBackupRecovery(db, appKey, original, 1);

input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    apply.disabled = true;
    staged = null;
    try {
        const text = await window.backup.readBackupFileText(file);
        await window.backup.inspectBackupText(text);
        staged = readBackupEnvelope(JSON.parse(text)).db;
        baseline = (await window.snapshot()).revision;
        status.textContent = '合成备份已检查，等待确认';
        apply.disabled = false;
    } catch (err) {
        window.__syntheticReadError = String(err?.message || '');
        status.textContent = '备份未通过检查，原数据未更改';
    } finally {
        input.value = '';
    }
});

apply.addEventListener('click', async () => {
    if (!staged) return;
    apply.disabled = true;
    try {
        const target = document.querySelector('[data-abort]').checked ? abortAfterFirstAdviceWrite(db) : db;
        const result = await replaceBackupRecovery(target, appKey, staged, baseline);
        status.textContent = result.ok ? '合成恢复已提交' : '合成恢复失败，已完整回滚';
        if (result.reason === 'aborted') apply.disabled = false;
    } catch {
        status.textContent = '合成恢复未开始，原数据未更改';
    }
});
