// Test-only entry, selected by the isolated browser fixture before data.init().
import { openActiveRecoveryAdapter } from '../../storage/recovery-domains.js';

export async function createRecoveryBootAdapter(options, factory = indexedDB) {
    const domain = await openActiveRecoveryAdapter(factory);
    if (!domain) throw new Error('测试启动没有已激活的恢复数据域');
    const { snapshot, revision } = await domain.read();
    if (!snapshot) throw new Error('测试启动没有已确认的恢复快照');
    let expectedRevision = revision;
    let lastResult = null;
    let reads = 0;
    const adapter = {
        mode: 'sol-recovery-pilot',
        isolated: true,
        read(key) {
            if (key === options.dbKey) {
                reads++;
                return structuredClone(snapshot);
            }
            if (key === options.cfgKey) return { mode: 'none', s3: {}, dav: {} };
            throw new Error('恢复试点拒绝读取其他存储键');
        },
        async write(key, value) {
            if (key === options.cfgKey) return;
            if (key !== options.dbKey) throw new Error('恢复试点拒绝写入其他存储键');
            lastResult = await domain.writeWorking(structuredClone(value), expectedRevision);
            if (!lastResult.ok) throw new Error('恢复数据已更新，请先核对再重新打开。');
            expectedRevision = lastResult.revision;
        },
        // Intentionally no localStorage mirror or background migration.
        flushSync() {},
        remove() { throw new Error('恢复试点不删除任何库'); }
    };
    return {
        adapter, mode: adapter.mode, migration: { ok: true },
        probe: () => ({ reads, revision: expectedRevision, lastResult })
    };
}
