import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { bindSyncAuthority } from './fixtures/sync-authority.mjs';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { backupImportPure, buildBackupImportPlan } from '../backup-import-pure.js';
import { planBackupRingPrune, sortSnapshotsNewestFirst } from '../backup-ring-pure.js';

function loadBackup(overrides = {}) {
  const code = readFileSync(new URL('../backup.js', import.meta.url), 'utf8');
  const sandbox = {
    window: { backupImportPure },
    Blob,
    Response,
    TextDecoder,
    TextEncoder,
    DecompressionStream,
    CompressionStream,
    crypto: globalThis.crypto,
    console,
    navigator: {},
    indexedDB: {},
    data: {}
  };
  Object.assign(sandbox, overrides);
  if (sandbox.data?.db && !sandbox.data.resolveStorageAdapter) {
    sandbox.data.flush ||= async () => {};
    bindSyncAuthority(sandbox.data);
  }
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, {
    filename: fileURLToPath(new URL('../backup.js', import.meta.url)),
    importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER
  });
  return sandbox.window.backup;
}

test('backup import detects gzip by magic bytes when Android omits .gz filename', async () => {
  const backup = loadBackup();
  const payload = JSON.stringify({ app: '训练助手', db: { schemaVersion: 1, actions: [] } });
  const gz = gzipSync(Buffer.from(payload));
  const file = new File([gz], 'rehab-backup', { type: 'application/octet-stream' });

  assert.equal(backup.isGzipBackupFile(file, new Uint8Array(gz.subarray(0, 2))), true);
  assert.equal(await backup.readBackupFileText(file), payload);
});

test('backup import still accepts plain json files', async () => {
  const backup = loadBackup();
  const payload = JSON.stringify({ db: { schemaVersion: 1 } });
  const file = new File([payload], 'rehab.json', { type: 'application/json' });

  assert.equal(backup.isGzipBackupFile(file, new Uint8Array(await file.arrayBuffer()).subarray(0, 2)), false);
  assert.equal(await backup.readBackupFileText(file), payload);
});

test('backup inspection refuses oversized plain or expanded archive content', async () => {
  const backup = loadBackup();
  const plain = JSON.stringify({ history: [{ id: 'fixture', note: 'x'.repeat(1024) }] });
  const compressed = gzipSync(Buffer.from(plain));
  assert.ok(compressed.byteLength < 128);
  await assert.rejects(backup.readBackupFileText(new File([compressed], 'test.gz'), 128), /内容超过/);
  await assert.rejects(backup.readBackupFileText(new File([plain], 'test.json'), 128), /文件超过/);
});

test('backup checksum works when crypto.subtle is unavailable on insecure Android HTTP', async () => {
  const backup = loadBackup({ crypto: {} });

  assert.equal(
    await backup.sha256Hex('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
  );
});

test('backup import plan reports schema and count risks before mutation', () => {
  const plan = buildBackupImportPlan({
    nextDb: { schemaVersion: 5, actions: [] },
    meta: { schemaVersion: 5, itemCounts: { actions: 1, history: 2 } },
    localDb: { actions: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], history: Array.from({ length: 8 }) },
    localSchemaVersion: 3,
    checksumStatus: 'verified'
  });

  assert.equal(plan.checksumStatus, 'verified');
  assert.deepEqual(plan.schemaRisk, {
    remote: 5,
    local: 3,
    message: '备份文件 schemaVersion(5) 高于本地(3)，导入可能导致兼容问题，是否继续？'
  });
  assert.deepEqual(plan.countRisks.map((risk) => risk.key), ['actions', 'history']);
  assert.equal(plan.needsSchemaConfirm, true);
  assert.equal(plan.needsCountConfirm, true);
});

test('backup preview rejects bad checksum before any snapshot or mutation', async () => {
  const alerts = [];
  const confirms = [];
  const snapshots = [];
  const localDb = { actions: [{ id: 'local' }], health: {} };
  const data = {
    SCHEMA_VERSION: 3,
    db: localDb,
    normalizeDb() {},
    save() {},
    async flush() {},
    render() {}
  };
  const backup = loadBackup({
    data,
    confirm(message) { confirms.push(message); return true; },
    alert(message) { alerts.push(message); }
  });
  backup.buildArchive = async () => ({ blob: new Blob(['before']), filename: 'before.json.gz' });
  backup.snapshotToRing = async (_blob, _filename, source) => { snapshots.push(source); };

  const file = new File([JSON.stringify({ db: { actions: [] }, checksum: '0'.repeat(64) })], 'bad.json', { type: 'application/json' });
  const target = { files: [file], value: 'selected' };
  await backup.importFile({ target });

  assert.deepEqual(snapshots, []);
  assert.equal(confirms.length, 0);
  assert.match(alerts.at(-1), /未通过/);
  await assert.rejects(backup.inspectBackupText(await file.text()), /checksum 不匹配/);
  assert.equal(data.db, localDb);
  assert.equal(target.value, '');
});

test('backup preview shows count-drop and newer local record risks without any writes or sync', async () => {
  const confirms = [];
  const snapshots = [];
  const alerts = [];
  const localDb = { history: Array.from({ length: 10 }, (_, id) => ({ id, updatedAt: 1000 })), health: {} };
  const noWrite = () => { throw new Error('unexpected write'); };
  const data = {
    SCHEMA_VERSION: 3,
    db: localDb,
    normalizeDb: noWrite, save: noWrite, flush: noWrite, render: noWrite
  };
  const backup = loadBackup({
    data,
    confirm(message) {
      confirms.push(message);
      return confirms.length === 1;
    },
    alert(message) { alerts.push(message); },
    ai: { init: noWrite },
    window: { backupImportPure, adviceCollections: { clear: noWrite, putMany: noWrite } },
  });
  backup.buildArchive = async () => ({ blob: new Blob(['before']), filename: 'before.json.gz' });
  backup.snapshotToRing = async (_blob, _filename, source) => { snapshots.push(source); };

  const remoteDb = { schemaVersion: 3, history: [{ id: 'remote' }], health: {} };
  const file = new File([JSON.stringify({ db: remoteDb, schemaVersion: 3,
    exportedAt: new Date(500).toISOString(), itemCounts: { history: 99 } })], 'drop.json', { type: 'application/json' });
  const target = { files: [file], value: 'selected' };
  await backup.importFile({ target });

  assert.deepEqual(snapshots, []);
  assert.deepEqual(confirms, []);
  assert.match(alerts[0], /暂停覆盖导入/);
  assert.match(alerts[0], /备份记录数量比本机少/);
  assert.match(alerts[0], /本机有比备份更新的训练记录/);
  assert.equal(data.db, localDb);
  assert.equal(target.value, '');
});

test('backup preview strictly validates containers while accepting old rows without IDs in read-only mode', async () => {
  const backup = loadBackup();
  for (const payload of [[], { db: [] }, { unrelated: true }, { db: { history: 'oops' } },
    { db: { health: [] } }, { db: { history: [null] } }]) {
    await assert.rejects(backup.inspectBackupText(JSON.stringify(payload)), /备份|训练助手/);
  }
  const { plan } = await backup.inspectBackupText(JSON.stringify({
    history: [{ duration: 0 }], health: { aiAdviceChat: [{ content: 'synthetic' }] }
  }));
  assert.equal(plan.remoteCounts.history, 1);
  assert.equal(plan.remoteCounts.advice, 1);
  assert.equal(plan.checksumStatus, 'missing');
});

test('backup export serializes and checksums the same bytes even if the live database changes', async () => {
  const data = { db: { history: [{ id: 'before' }], health: {} }, SCHEMA_VERSION: 3 };
  const realCrypto = globalThis.crypto;
  const backup = loadBackup({
    data, crypto: { subtle: { digest(algorithm, bytes) {
      data.db.history.push({ id: 'after' });
      return realCrypto.subtle.digest(algorithm, bytes);
    } } }
  });
  const archive = await backup.buildArchive();
  const text = await backup.readBackupFileText(new File([archive.blob], archive.filename));
  const payload = JSON.parse(text);
  const { plan } = await loadBackup({ data }).inspectBackupText(text);
  assert.deepEqual(payload.db.history, [{ id: 'before' }]);
  assert.equal(payload.itemCounts.history, 1);
  assert.equal(plan.checksumStatus, 'verified');
});

test('remote archive omits device-specific sync state without changing the local data or export', async () => {
  const syncMeta = { pendingQueue: [{ remotePath: 'old/manifest.json' }], lastIncrementalTs: 10 };
  const data = { db: { history: [{ id: 'kept' }], health: {}, syncMeta }, SCHEMA_VERSION: 3 };
  const backup = loadBackup({ data });
  for (const omitSyncMeta of [true, false]) {
    const { blob, filename } = await backup.buildArchive({ omitSyncMeta });
    const text = await backup.readBackupFileText(new File([blob], filename));
    const envelope = JSON.parse(text);
    assert.equal(Object.hasOwn(envelope.db, 'syncMeta'), !omitSyncMeta);
    assert.equal((await backup.inspectBackupText(text)).plan.checksumStatus, 'verified');
    assert.deepEqual(envelope.db.history, [{ id: 'kept' }]);
  }
  assert.equal(data.db.syncMeta, syncMeta);
});

test('backup ring prune keeps newest critical pre-import and pre-pull snapshots', () => {
  const snapshots = Array.from({ length: 12 }, (_, index) => ({
    id: `manual-${index}`,
    source: 'manual',
    createdAt: 1000 + index,
    size: 1
  }));
  snapshots.push(
    { id: 'pre-import-old', source: 'pre-import', createdAt: 900, size: 1 },
    { id: 'pre-import-new', source: 'pre-import', createdAt: 1005, size: 1 },
    { id: 'pre-pull-only', source: 'pre-pull', createdAt: 850, size: 1 }
  );

  const plan = planBackupRingPrune(snapshots, { maxCount: 10 });

  assert.equal(plan.deleteIds.includes('pre-import-new'), false);
  assert.equal(plan.deleteIds.includes('pre-pull-only'), false);
  assert.equal(plan.deleteIds.includes('pre-import-old'), true);
  assert.ok(plan.keepItems.length >= 10);
});

test('backup ring prune keeps a minimum recovery set when quota is low', () => {
  const snapshots = [
    { id: 'manual-old', source: 'manual', createdAt: 1, size: 1024 },
    { id: 'pre-pull', source: 'pre-pull', createdAt: 2, size: 1024 },
    { id: 'pre-import', source: 'pre-import', createdAt: 3, size: 1024 },
    { id: 'manual-new', source: 'manual', createdAt: 4, size: 1024 },
    { id: 'manual-newer', source: 'manual', createdAt: 5, size: 1024 }
  ];

  const plan = planBackupRingPrune(snapshots, { quotaLow: true, quotaLowCount: 3, maxBytes: 1 });
  const keptIds = plan.keepItems.map((item) => item.id);

  assert.deepEqual(keptIds, ['manual-newer', 'pre-import', 'pre-pull']);
  assert.deepEqual(plan.deleteIds, ['manual-new', 'manual-old']);
});

test('backup ring snapshot list sorts newest first', () => {
  const sorted = sortSnapshotsNewestFirst([
    { id: 'old', createdAt: 1 },
    { id: 'new', createdAt: 3 },
    { id: 'middle', createdAt: 2 }
  ]);

  assert.deepEqual(sorted.map((item) => item.id), ['new', 'middle', 'old']);
});

test('complete archive refuses authoritative cold read rejection instead of silently exporting recent live rows', async () => {
  const data = { db: { history: [], health: { aiAdviceChat: [{ id: 'recent' }] } }, SCHEMA_VERSION: 3,
    flush: async () => {} };
  const adapter = bindSyncAuthority(data);
  adapter.readTrustedSnapshot = async () => { throw new Error('cold read rejected'); };
  const backup = loadBackup({ data, window: { backupImportPure, adviceCollections: { async getAll() { throw Error('raw API must not be called'); } } } });
  await assert.rejects(backup.buildArchive(), /cold read rejected/);
  assert.deepEqual(data.db.health.aiAdviceChat, [{ id: 'recent' }]);
});

test('complete archive exports genuine empty cold collection and never substitutes recent live rows', async () => {
  const data = { db: { history: [], health: { aiAdviceChat: [{ id: 'recent' }] } }, SCHEMA_VERSION: 3,
    flush: async () => {} };
  const adapter = bindSyncAuthority(data);
  adapter.readTrustedSnapshot = async () => ({ snapshot: { history: [], health: { aiAdviceChat: [] } }, revision: 1 });
  const backup = loadBackup({ data });
  const { blob, filename } = await backup.buildArchive();
  const payload = JSON.parse(await backup.readBackupFileText(new File([blob], filename)));
  assert.equal(payload.itemCounts.advice, 0);
  assert.deepEqual(payload.db.health.aiAdviceChat, []);
  assert.deepEqual(data.db.health.aiAdviceChat, [{ id: 'recent' }]);
});

test('explicit local archive reads pending protected package in the same trusted capture, never separate raw KV', async () => {
  const cipher = { s: Buffer.alloc(16, 1).toString('base64'), i: Buffer.alloc(12, 2).toString('base64'), d: Buffer.alloc(48, 3).toString('base64') };
  const data = { db: { history: [], health: { aiAdviceChat: [] } }, SCHEMA_VERSION: 3, flush: async () => {} };
  const adapter = bindSyncAuthority(data), requests = [];
  adapter.readTrustedSnapshot = async (...args) => {
    requests.push(args);
    return { snapshot: structuredClone(data.db), revision: 1, ...(args[2] ? { localBackupAi: cipher } : {}) };
  };
  const backup = loadBackup({ data, window: { backupImportPure, storageIdb: { get() { throw Error('separate raw pending read forbidden'); } } } });
  const local = await backup.buildArchive({ includeLocalBackupAi: true });
  const localDb = JSON.parse(await backup.readBackupFileText(new File([local.blob], local.filename))).db;
  assert.deepEqual(localDb.encryptedAi, cipher);
  const cloud = await backup.buildArchive({ omitSyncMeta: true, includeLocalBackupAi: true });
  const cloudDb = JSON.parse(await backup.readBackupFileText(new File([cloud.blob], cloud.filename))).db;
  assert.equal(cloudDb.encryptedAi, undefined);
  assert.deepEqual(requests.map(args => args[2]), [true, false]);
});
