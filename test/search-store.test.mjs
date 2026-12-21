// @ts-nocheck
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import * as searchPolicyPure from '../search-policy-pure.mjs';

const source = readFileSync(new URL('../search-store.js', import.meta.url), 'utf8');

test('saving provider metadata with a blank key preserves the existing secret', async () => {
  const root = {
    searchPolicyPure,
    ai: { cfg: {}, async persist() {}, persistDataDb() {}, async idbSet() {} },
    addEventListener() {}
  };
  const context = { window: root, localStorage: { setItem() {}, getItem() { return null; } }, JSON, Object, String, Error };
  vm.runInNewContext(source, context);
  root.searchStore.config = searchPolicyPure.normalizeSearchConfig({ searchProviders: [{ id: 'one', type: 'brave', name: 'One' }] });
  root.searchStore.keyMap = { one: 'existing-secret' };
  await root.searchStore.saveProvider({ id: 'one', type: 'brave', name: 'Renamed' }, '');
  assert.equal(root.searchStore.apiKeyFor('one'), 'existing-secret');
  await root.searchStore.removeProvider('one');
  assert.equal(root.searchStore.apiKeyFor('one'), '');
});

test('local no-key providers are discoverable but never eligible without the same-origin bridge', async () => {
  const expectedIds = ['rehab_builtin_local_ddg', 'rehab_builtin_local_ddg_lite', 'rehab_builtin_local_bing'];
  const events = [];
  let statusReady = false;
  let statusCalls = 0;
  const root = {
    searchPolicyPure,
    location: { origin: 'http://127.0.0.1:18773' },
    addEventListener() {},
    dispatchEvent(event) { events.push(event.type); },
    async fetch(url, init) {
      statusCalls++;
      assert.equal(url, '/__rehab/search/status');
      assert.equal(init.credentials, 'omit');
      assert.equal(init.redirect, 'error');
      assert.equal(init.body, undefined);
      return { ok: true, async json() { return { ready: statusReady }; } };
    }
  };
  vm.runInNewContext(source, {
    window: root, AbortController, setTimeout, clearTimeout,
    CustomEvent: class { constructor(type) { this.type = type; } }
  });
  const store = root.searchStore;
  const eligible = () => Array.from(store.getProviders()).filter(p => p.localBridge);
  const visible = () => Array.from(store.getProviderChoices()).filter(p => p.localBridge);
  assert.equal(eligible().length, 0);
  assert.deepEqual(visible().map(p => p.id), expectedIds);
  assert.ok(visible().every(p => p.available === false && p.unavailableReason));
  assert.equal(await store.checkLocalBridge(), false);
  assert.equal(eligible().length, 0);
  assert.deepEqual(events, ['rehab:local-search-changed']);
  statusReady = true;
  root.location.origin = 'http://127.0.0.1:18782';
  store.localBridgeCheckedAt = 0;
  assert.equal(await store.checkLocalBridge(), true);
  assert.deepEqual(eligible().map(p => p.id), expectedIds);
  assert.ok(visible().every(p => p.available !== false));
  assert.deepEqual(events, ['rehab:local-search-changed', 'rehab:local-search-changed']);
  root.location.origin = 'https://rehab.example';
  assert.equal(await store.checkLocalBridge(), false);
  assert.equal(statusCalls, 2);
  assert.equal(eligible().length, 0);
  assert.ok(visible().every(p => p.available === false));
  root.location.origin = 'http://127.0.0.1:18783';
  assert.equal(await store.checkLocalBridge(), false);
  assert.equal(eligible().length, 0);
  assert.equal(statusCalls, 2);
});
