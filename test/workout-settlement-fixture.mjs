import vm from 'node:vm';
import { readFileSync } from 'node:fs';
// Unit fixture only: snapshots become durable on explicit flush, never on save.
// Native IDB abort coverage is separately exercised in an actual browser.
export function installSettlementFixture(ctx, data, existingStorage) {
    const values = new Map();
    const storage = existingStorage || {
        getItem(key) { return values.get(key) ?? null; },
        setItem(key, value) { values.set(key, String(value)); },
        removeItem(key) { values.delete(key); }
    };
    ctx.localStorage = storage;
    ctx.window.loadAppScript = async name => {
        if (name !== 'src/features/workout/settlement-commit') throw new Error('unexpected fixture script');
        vm.runInContext(readFileSync(new URL('../src/features/workout/settlement-commit.js', import.meta.url), 'utf8'), ctx);
    };
    ctx.structuredClone = structuredClone;
    ctx.window.workout = ctx.workout || ctx.window.workout;
    ctx.window.data = data;
    data.DB_KEY = '__settlement_test_db';
    data._storageMode = 'localStorage';
    data._readyState = 'ready';
    data.db.history ||= [];
    let seq = 0;
    data.generateRecordId ||= prefix => prefix + '-' + (++seq);
    data.flush = async () => {
        if (data.failSettlementFlush) throw new Error('injected write failure');
        storage.setItem(data.DB_KEY, JSON.stringify(data.db));
    };
    return storage;
}
