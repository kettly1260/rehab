// @ts-nocheck
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

test('local recovery on plain HTTP fences three collections, follows verified generations and preserves later working saves', { timeout: 45000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    const origin = 'http://rehab-restore.test';
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
        await context.route(origin + '/**', async route => {
            const pathname = new URL(route.request().url()).pathname;
            if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: `<script src="/storage/idb.js"></script>
                <script type="module">
                  import * as restore from '/storage/local-restore-generation.js';
                  for (const name of ['captureLocalRestoreFence', 'publishLocalRestore', 'writeRestoredWorking']) {
                    window.storageIdb[name] = (...args) => restore[name](window.storageIdb, ...args);
                  }
                </script>` });
            if (!['/storage/idb.js', '/storage/local-restore-generation.js', '/storage/local-backup-ai.js', '/storage/working-revision.js','/storage/emergency-recovery-selection.js','/storage/goal-emergency-codec.js','/storage/goal-emergency-journal.js', '/storage/working-row-commit.js'].includes(pathname)) return route.abort();
            return route.fulfill({
                contentType: 'text/javascript',
                body: await readFile(new URL('..' + pathname, import.meta.url), 'utf8')
            });
        });
        const old = await context.newPage();
        const stale = await context.newPage();
        for (const page of [old, stale]) {
            await page.goto(origin);
            await page.evaluate(() => window.storageIdb.open());
        }
        const base = await old.evaluate(async () => {
            const idb = window.storageIdb;
            const db = await idb.open();
            const tx = db.transaction(['kv', 'history', 'ai_messages'], 'readwrite');
            const done = new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = reject; });
            tx.objectStore('kv').put({ shown: 'before', history: [], health: { aiAdviceChat: [] } }, 'db');
            tx.objectStore('kv').put({ mode: 'dav' }, 'cfg');
            tx.objectStore('history').put({ id: 'old-session', updatedAt: 1 });
            tx.objectStore('ai_messages').put({ id: 'old-chat', updatedAt: 1 });
            await done;
            window.__localRestoreFence = await idb.captureLocalRestoreFence('db', 'cfg');
            return { secure: isSecureContext, history: window.__localRestoreFence.history, advice: window.__localRestoreFence.advice };
        });
        assert.deepEqual(base, {
            secure: false, history: [{ id: 'old-session', updatedAt: 1 }], advice: [{ id: 'old-chat', updatedAt: 1 }]
        });
        await stale.evaluate(() => window.storageIdb.set('cfg', { mode: 'none' }));
        const rejected = await old.evaluate(async () => {
            const idb = window.storageIdb;
            const snapshot = { shown: 'should not be visible', history: [], health: { aiAdviceChat: [] } };
            const staleCfg = await idb.publishLocalRestore({ dbKey: 'db', cfgKey: 'cfg', cfg: { mode: 'none' }, snapshot, fence: window.__localRestoreFence });
            window.__localRestoreFence = await idb.captureLocalRestoreFence('db', 'cfg');
            const db = await idb.open();
            const tx = db.transaction(['history', 'ai_messages'], 'readwrite');
            const done = new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = reject; });
            tx.objectStore('ai_messages').add({ id: 'after-preview', updatedAt: 2 });
            await done;
            const staleRows = await idb.publishLocalRestore({ dbKey: 'db', cfgKey: 'cfg', cfg: { mode: 'none' }, snapshot, fence: window.__localRestoreFence });
            return { staleCfg, staleRows, name: idb.activeDatabaseName, databaseNames: (await indexedDB.databases()).map(item => item.name) };
        });
        assert.deepEqual(rejected, {
            staleCfg: { ok: false, reason: 'stale_source' },
            staleRows: { ok: false, reason: 'stale_source' },
            name: 'rehab_pro_storage', databaseNames: ['rehab_pro_storage']
        });
        const publication = await old.evaluate(async () => {
            const idb = window.storageIdb;
            const fence = await idb.captureLocalRestoreFence('db', 'cfg');
            return idb.publishLocalRestore({
                dbKey: 'db', cfgKey: 'cfg', cfg: { mode: 'none' }, fence,
                snapshot: {
                    shown: 'restored',
                    history: [{ id: 'new-session', updatedAt: 3 }],
                    health: { aiAdviceChat: [{ id: 'new-chat', updatedAt: 3, deleted: true, versions: [{ id: 'original', createdAt: 1 }] },
                        { id: 'versioned-chat', updatedAt: 5, versions: [{ id: 'v1', createdAt: 1 }] }] }
                }
            });
        });
        assert.match(publication.databaseName, /^rehab_pro_restore_[a-f0-9]{32}$/);
        assert.equal(publication.ok, true);
        assert.deepEqual(await stale.evaluate(async () => {
            const idb = window.storageIdb;
            await idb.set('db', { shown: 'another tab edited the old domain' });
            return { current: await idb.isCurrentLocalRestoreGeneration(), name: idb.activeDatabaseName };
        }), { current: false, name: 'rehab_pro_storage' });

        const restored = await context.newPage();
        await restored.goto(origin);
        assert.deepEqual(await restored.evaluate(async () => {
            const idb = window.storageIdb;
            await idb.open();
            const fence = await idb.captureLocalRestoreFence('db', 'cfg');
            return { shown: fence.metadata.shown, cfg: fence.cfg.mode, name: idb.activeDatabaseName,
                indexes: [...(await idb.open()).transaction('history', 'readonly').objectStore('history').indexNames] };
        }), { shown: 'restored', cfg: 'none', name: publication.databaseName, indexes: ['byDateKey', 'byUpdatedAt'] });

        const after = await restored.evaluate(async () => {
            const idb = window.storageIdb;
            const first = await idb.captureLocalRestoreFence('db', 'cfg');
            const revisions = await import('/storage/working-revision.js');
            const expectedRevision = revisions.revisionState(first.workingRevision, first.metadata);
            await idb.writeRestoredWorking('db', {
                meta: { ...first.metadata, shown: 'edited after restore' },
                history: [{ id: 'written-session', updatedAt: 4 }],
                advice: [{ id: 'new-chat', updatedAt: 9, deleted: false },
                    { id: 'versioned-chat', updatedAt: 8, versions: [{ id: 'v2', createdAt: 6 }] }]
            }, { expectedRevision, nextRevision: revisions.newRevision() });
            const current = await idb.captureLocalRestoreFence('db', 'cfg');
            const second = await idb.publishLocalRestore({
                dbKey: 'db', cfgKey: 'cfg', cfg: { mode: 'none' }, fence: current,
                snapshot: { shown: 'restored again', history: [], health: { aiAdviceChat: [] } }
            });
            let blocked = false;
            try {
                await idb.writeRestoredWorking('db', { meta: { shown: 'stale' }, history: [], advice: [] }, { expectedRevision: revisions.revisionState(current.workingRevision, current.metadata), nextRevision: revisions.newRevision() });
            } catch { blocked = true; }
            return { blocked, second, shown: current.metadata.shown,
                sessions: current.history.map(row => row.id),
                advice: current.advice.map(row => [row.id, !!row.deleted, row.versions.map(version => version.id)]) };
        });
        assert.deepEqual(after.sessions, ['written-session']);
        assert.deepEqual(after.advice, [['new-chat', true, ['original']], ['versioned-chat', false, ['v1', 'v2']]]);
        assert.equal(after.shown, 'edited after restore');
        assert.equal(after.blocked, true);
        assert.equal(after.second.ok, true);
        const final = await context.newPage();
        await final.goto(origin);
        assert.deepEqual(await final.evaluate(async () => {
            const idb = window.storageIdb;
            const fence = await idb.captureLocalRestoreFence('db', 'cfg');
            return { shown: fence.metadata.shown, name: idb.activeDatabaseName, history: fence.history, advice: fence.advice };
        }), { shown: 'restored again', name: after.second.databaseName, history: [], advice: [] });
    } finally {
        await context.close();
        await browser.close();
    }
});
