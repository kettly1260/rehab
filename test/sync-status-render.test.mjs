import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const source = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');

test('Sync diagnostics render ordinary punctuation literally without changing the queue or starting sync', () => {
    const statusView = { innerHTML: '' };
    const retry = { disabled: true, 'aria-disabled': 'true', setAttribute(name, value) { this[name] = value; } };
    const data = {
        cfg: { mode: 'webdav', solSyncSpace: 'isolated-v2' },
        db: { syncMeta: {
            lastArchiveDate: '2026-12-17 <本地> & "历史"',
            pendingQueue: [{ reason: "等待 '训练目录' & <归档>" }],
            conflictLog: []
        } }
    };
    const dataBefore = structuredClone(data);
    const window = {};
    const sandbox = createContext({ window, data, document: {
        getElementById: id => ({ syncDetailStatus: statusView, syncRetryBtn: retry })[id] || null
    } });
    runInContext(source('render-safe.js'), sandbox);
    runInContext(source('sync-status.js'), sandbox);
    const diagnostics = /** @type {{syncStatus: any}} */ (window).syncStatus;
    diagnostics.meta.state = 'syncing';
    diagnostics.meta.mode = 'webdav';
    diagnostics.meta.lastError = '读取 <训练> & 记录失败';
    diagnostics.meta.detail = '正在检查 <本机> & 云端';
    // Only the renderer is called; this harness has no service, storage or timers.
    diagnostics.render();

    const textFor = label => statusView.innerHTML
        .split('<strong>' + label + '</strong><span>')[1]?.split('</span>')[0];
    assert.equal(textFor('最近错误'), '读取 &lt;训练&gt; &amp; 记录失败');
    assert.equal(textFor('最近归档'), '2026-12-17 &lt;本地&gt; &amp; &quot;历史&quot;');
    assert.equal(textFor('队列原因'), '等待 &#39;训练目录&#39; &amp; &lt;归档&gt;');
    assert.equal(textFor('状态'), '正在检查 &lt;本机&gt; &amp; 云端');
    assert.equal(textFor('待重试'), '1');
    assert.equal(retry['aria-disabled'], 'false');
    assert.equal(diagnostics.meta.lastError, '读取 <训练> & 记录失败');
    assert.deepEqual(data, dataBefore);
});
