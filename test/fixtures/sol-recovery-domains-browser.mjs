// @ts-nocheck
import { activateRecoveryDomain, openActiveRecoveryAdapter, prepareRecoveryDomain } from '../../storage/recovery-domains.js';

const status = document.querySelector('[role="status"]');
let candidate = null;
let bound = await openActiveRecoveryAdapter(indexedDB);

const old = window.storageIdb;
window.putLegacy = () => old.set('snapshot', { history: [{ id: 'old-tab-only' }] });
window.legacyRead = () => old.get('snapshot');
window.adopt = async () => {
    bound?.close();
    bound = await openActiveRecoveryAdapter(indexedDB);
};
window.boundRead = async () => bound?.read() ?? null;
window.boundWrite = async (snapshot, revision) => bound?.writeWorking(snapshot, revision) ?? null;
window.attemptReject = () => activateRecoveryDomain(indexedDB, candidate && { ...candidate, revision: 9000 });

document.querySelector('[data-prepare]').addEventListener('click', async () => {
    const variant = document.querySelector('select').value;
    candidate = await prepareRecoveryDomain(indexedDB, {
        schemaVersion: 3,
        history: variant === 'empty' ? [] : [{ id: 'new-domain-only', duration: 0 }],
        health: { weeklyGoalSessions: 0, aiAdviceChat: [
            { id: 'old-advice-1', updatedAt: 1 },
            { id: 'old-advice-2', updatedAt: 1 },
            { id: 'working-advice', updatedAt: 2 }
        ] }
    });
    status.textContent = '已准备，未切换';
});

document.querySelector('[data-activate]').addEventListener('click', async () => {
    if (!candidate) return;
    const result = await activateRecoveryDomain(indexedDB, candidate);
    status.textContent = result.ok ? '已切换到独立恢复库' : '未切换，原恢复库不变';
});

document.documentElement.dataset.ready = '1';
