// Rare conflict export/review; lazily loaded by strict sync only when needed.
export async function exportAiCipherBackup(payload) {
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `rehab-ai-cipher-backup-${Date.now()}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
export async function resolveConflictChoice(owner,kind,localValue,remoteValue,summary='') {
        const localTs = Number(localValue?.updatedAt || 0);
        const remoteTs = Number(remoteValue?.updatedAt || 0);
        const lines = [
            `检测到 ${kind} 双端冲突。`,
            summary,
            `本地时间: ${localTs ? new Date(localTs).toLocaleString() : '未知'}`,
            `远端时间: ${remoteTs ? new Date(remoteTs).toLocaleString() : '未知'}`,
            '',
            '确定：保留本地',
            '取消：使用远端'
        ].filter(Boolean);
        const useLocal = confirm(lines.join('\n'));
        if (useLocal) return { choice: 'local', value: localValue };
        const exportBackup = confirm('是否先导出本地冲突备份 JSON？');
        if (exportBackup) await owner.exportAiCipherBackup({ kind, localValue, remoteValue, exportedAt: new Date().toISOString() });
        return { choice: 'remote', value: remoteValue };
    }
