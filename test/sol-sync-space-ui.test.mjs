import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../sync-ui.js', import.meta.url), 'utf8');
function harness(cfg, confirm = () => false) {
    const elements = new Map();
    const get = (id) => {
        if (!elements.has(id)) {
            elements.set(id, {
                value: '', hidden: false,
                classList: { toggle(_className, hide) { elements.get(id).hidden = hide; } }
            });
        }
        return elements.get(id);
    };
    const statuses = [];
    let inspections = 0;
    let rebuilds = 0;
    const window = { sync: {
        async verifyRemote() { inspections++; return { ok: true }; },
        isIsolatedSpace() { return cfg.solSyncSpace === 'isolated-v2'; },
        async fullBackup() { rebuilds++; },
        setStatus(...args) { statuses.push(args); }
    } };
    vm.runInNewContext(source, { window, data: { cfg }, document: { getElementById: get }, confirm });
    return { ui: window.syncUi, get, statuses, inspections: () => inspections, rebuilds: () => rebuilds };
}

test('legacy configurations show read-only inspection instead of upload or download', async () => {
    const cfg = { mode: 'webdav' };
    const { ui, get, statuses, inspections } = harness(cfg);
    ui.writeConfigForm(cfg);
    assert.equal(get('syncSpace').value, 'legacy-readonly');
    assert.equal(get('syncIsolatedActions').hidden, true);
    assert.equal(get('syncLegacyActions').hidden, false);
    await ui.inspectLegacy();
    assert.equal(inspections(), 1);
    assert.deepEqual(statuses, [['legacy', '旧快照可读取；本机数据未改动']]);
});

test('unsaved selection cannot switch actions; confirmed isolated configuration hides legacy inspection', async () => {
    const cfg = { mode: 's3' };
    const { ui, get, inspections } = harness(cfg);
    ui.writeConfigForm(cfg);
    get('syncSpace').value = 'isolated-v2';
    assert.equal(get('syncIsolatedActions').hidden, true);
    Object.assign(cfg, ui.readConfigForm(cfg));
    ui.renderSpaceControls(cfg);
    assert.equal(get('syncIsolatedActions').hidden, false);
    assert.equal(get('syncLegacyActions').hidden, true);
    await ui.inspectLegacy();
    assert.equal(inspections(), 0);
});

test('only a saved isolated space with explicit confirmation can request a snapshot rebuild', async () => {
    let confirmRebuild = false;
    const cfg = { mode: 's3' };
    const { ui, rebuilds } = harness(cfg, () => confirmRebuild);
    await ui.rebuildIsolated();
    cfg.solSyncSpace = 'isolated-v2';
    await ui.rebuildIsolated();
    assert.equal(rebuilds(), 0);
    confirmRebuild = true;
    await ui.rebuildIsolated();
    assert.equal(rebuilds(), 1);
});
