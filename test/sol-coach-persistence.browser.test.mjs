// @ts-nocheck
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const origin = 'http://127.0.0.1:38517';
const root = fileURLToPath(new URL('../', import.meta.url));
const mime = {
    '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
    '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2'
};
const cache = new Map();
const answer = '这是一条仅供离线持久化验收的新答复';
const question = '这是一条仅供离线持久化验收的新问题';
const fixedSentinel = 'fixed-ordinary-only';
const key = 'rehab_pro_universal_db';
const recoveryPath = '/storage/recovery-domains.js';
const seedPath = '/sol-synthetic-persist-seed';

function archive() {
    const start = Date.now() - 8 * 60000;
    return {
        schemaVersion: 1, lastModified: start, actions: [], routines: [],
        history: [{ id: 'recovered-training-1', date: new Date(start).toISOString(), duration: 40 }],
        health: { profile: { age: 37 }, aiAdviceChat: Array.from({ length: 64 }, (_, i) => ({
            id: 'old-coach-' + i, at: new Date(start + i * 1000).toISOString(), updatedAt: start + i * 1000,
            role: i % 2 ? 'assistant' : 'user', content: '合成既有对话 ' + i
        })) }
    };
}

async function serverless(context, requests) {
    await context.route('**/*', async route => {
        const url = new URL(route.request().url());
        const pathname = url.pathname === '/' ? '/index.html' : url.pathname;
        const absolute = path.resolve(root, '.' + pathname);
        if (url.origin !== origin || path.relative(root, absolute).startsWith('..')) {
            if (['fetch', 'xhr'].includes(route.request().resourceType())) requests.push(url.origin);
            return route.abort();
        }
        if (pathname === seedPath) return route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><meta charset="utf-8"><script src="/storage/idb.js"></script><script src="/storage/idb-advice-collections.js"></script>'
        });
        try {
            if (!cache.has(pathname)) cache.set(pathname, await readFile(absolute));
            let body = cache.get(pathname);
            if (pathname === '/storage/migrate.js') body = body.toString('utf8') + `
                if (new URLSearchParams(location.search).get('solRecoveryBoot') === 'fixture') {
                    window.storageMigrate.createAdapter = async (options) => {
                        // The fixed collection is deliberately available, but must stay isolated.
                        await window.loadAppScript('storage/idb-advice-collections');
                        const { createRecoveryBootAdapter } = await import('/test/fixtures/sol-recovery-boot-adapter.mjs');
                        const result = await createRecoveryBootAdapter(options);
                        window.__solRecoveredBoot = result.probe;
                        return result;
                    };
                }
            `;
            return route.fulfill({ body, contentType: mime[path.extname(absolute)] || 'application/octet-stream' });
        } catch { return route.fulfill({ status: 404 }); }
    });
}

async function seed(context, snapshot, recovered) {
    const setup = await context.newPage();
    await setup.goto(origin + seedPath);
    await setup.evaluate(async ({ snapshot, recovered, key, fixedSentinel, recoveryPath }) => {
        localStorage.setItem('storageVersion', '4');
        if (!recovered) {
            localStorage.setItem(key, JSON.stringify(snapshot));
            return;
        }
        await window.adviceCollections.putMany([{ id: fixedSentinel, role: 'assistant',
            at: new Date().toISOString(), updatedAt: Date.now(), content: '普通库哨兵，不得读进隔离页' }]);
        const recovery = await import(recoveryPath);
        const candidate = await recovery.prepareRecoveryDomain(indexedDB, snapshot);
        if (!(await recovery.activateRecoveryDomain(indexedDB, candidate)).ok) throw Error('isolated seed failed');
    }, { snapshot, recovered, key, fixedSentinel, recoveryPath });
    await setup.close();
}

async function openCoach(context, recovered, errors) {
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + '/index.html' + (recovered ? '?solRecoveryBoot=fixture' : '') + '#/ai-coach');
    await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'ai-coach' && window.data?._readyState === 'ready');
    assert.equal(await page.evaluate(() => window.data._storageMode), recovered ? 'sol-recovery-pilot' : 'idb');
    await page.locator('#advicePrompt').waitFor();
    return page;
}

async function authoritative(page, recovered) {
    return page.evaluate(async ({ recovered, recoveryPath }) => {
        if (!recovered) return { rows: await window.adviceCollections.getAll() };
        const { openActiveRecoveryAdapter } = await import(recoveryPath);
        const domain = await openActiveRecoveryAdapter(indexedDB);
        try {
            const { snapshot, revision } = await domain.read();
            return { rows: snapshot.health.aiAdviceChat, revision, rehabWeekly: snapshot.health.rehabWeekly || [] };
        } finally { domain.close(); }
    }, { recovered, recoveryPath });
}

function verifyRows(rows, old, label) {
    assert.equal(rows.length, old.length + 2, label);
    assert.ok(old.every(expected => rows.some(row => row.id === expected.id && row.content === expected.content)), label);
    assert.equal(rows.filter(row => row.content === question && row.role === 'user').length, 1, label);
    assert.equal(rows.filter(row => row.content === answer && row.role === 'assistant' && !row.pending).length, 1, label);
    assert.equal(rows.some(row => row.id === fixedSentinel), false, label);
}

async function updateRecoveryFromAnotherTab(context, newGeneration) {
    const tab = await context.newPage();
    try {
        await tab.goto(origin + seedPath);
        return await tab.evaluate(async ({ recoveryPath, newGeneration }) => {
            const recovery = await import(recoveryPath);
            const domain = await recovery.openActiveRecoveryAdapter(indexedDB);
            try {
                const { revision, snapshot } = await domain.read();
                snapshot.health.rehabWeekly = [{
                    id: 'concurrent-rx', weekStart: new Date().toISOString().slice(0, 10),
                    actions: [{ name: '仅用于验收的停做动作', prescriptionActionId: 'concurrent-stop',
                        status: 'stopped', spec: { mode: 'hold', sets: 1, reps: 0, work: 10 } }]
                }];
                snapshot.lastModified = Math.max(Date.now(), Number(snapshot.lastModified) + 1);
                if (!newGeneration) return await domain.writeWorking(snapshot, revision);
                const candidate = await recovery.prepareRecoveryDomain(indexedDB, snapshot);
                return await recovery.activateRecoveryDomain(indexedDB, candidate);
            } finally { domain.close(); }
        }, { recoveryPath, newGeneration });
    } finally { await tab.close(); }
}

async function staleCoachSend(page, reason) {
    const marker = '不会写回的' + reason + '回复';
    await page.bringToFront();
    await page.evaluate(marker => {
        window.ai.resolveTaskConfig = () => ({ enabled: true, provider: 'openai', model: 'synthetic-offline' });
        window.ai.runStream = async (_task, _messages, _budget, onToken) => {
            onToken?.(marker, marker);
            return { text: marker, meta: { finishReason: 'stop' } };
        };
    }, marker);
    await page.locator('#advicePrompt').fill(marker + '对应问题');
    await page.locator('#adviceSendBtn').tap();
    await page.getByText(marker, { exact: true }).waitFor();
    await page.waitForFunction(reason => !window.data._pendingPersistPromise
        && window.__solRecoveredBoot().lastResult?.reason === reason, reason);
    assert.equal(await page.evaluate(() => window.data._dbDirty), true);
}

test('Coach sends one synthetic turn that naturally survives ordinary IDB and isolated recovery on touch UI', { timeout: 95000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        for (const size of [{ width: 390, height: 844 }, { width: 820, height: 1180 }]) {
            const snapshot = archive();
            for (const recovered of [false, true]) {
                const context = await browser.newContext({ viewport: size, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
                try {
                    const outside = [], errors = [];
                    const label = `${recovered ? 'recovery' : 'ordinary'} ${size.width}×${size.height}`;
                    await serverless(context, outside);
                    await seed(context, snapshot, recovered);
                    let page = await openCoach(context, recovered, errors);
                    await page.evaluate(({ answer, recovered, question }) => {
                        let releaseModel, releaseFirstWrite;
                        const modelGate = new Promise(resolve => { releaseModel = resolve; });
                        const writeGate = new Promise(resolve => { releaseFirstWrite = resolve; });
                        const probe = window.__coachPersist = { modelCalls: 0, snapshots: [], releaseModel, releaseFirstWrite };
                        window.ai.resolveTaskConfig = () => ({ enabled: true, provider: 'openai', model: 'synthetic-offline' });
                        window.ai.runStream = async (_task, _messages, _budget, onToken) => {
                            probe.modelCalls++;
                            await modelGate;
                            onToken?.(answer, answer);
                            return { text: answer, meta: { finishReason: 'stop' } };
                        };
                        if (!recovered) return;
                        const innerWrite = window.data._storage.write.bind(window.data._storage);
                        window.data._storage.write = async (key, value) => {
                            const rows = value?.health?.aiAdviceChat;
                            if (!rows?.some(row => row.content === question)) return innerWrite(key, value);
                            const hasAnswer = rows.some(row => row.content === answer);
                            probe.snapshots.push(hasAnswer);
                            if (probe.snapshots.length === 1) {
                                await innerWrite(key, value);
                                probe.firstWriteCommitted = true;
                                await writeGate;
                                return;
                            }
                            return innerWrite(key, value);
                        };
                    }, { recovered, answer, question });
                    await page.locator('#advicePrompt').fill(question);
                    await page.locator('#adviceSendBtn').tap();
                    await page.waitForFunction(() => window.__coachPersist.modelCalls === 1);
                    if (recovered) {
                        await page.waitForFunction(() => window.__coachPersist.firstWriteCommitted);
                        const first = await authoritative(page, true);
                        assert.ok(first.rows.some(row => row.content === question));
                        assert.ok(!first.rows.some(row => row.content === answer));
                    }
                    await page.evaluate(() => window.__coachPersist.releaseModel());
                    await page.getByText(answer, { exact: true }).waitFor();
                    await page.waitForFunction(() => !window.data._adviceSending);
                    if (recovered) await page.evaluate(() => window.__coachPersist.releaseFirstWrite());
                    // Deliberately never call data.flush(): acceptance depends on normal UI writeback.
                    await page.waitForFunction(() => !window.data._dbDirty && !window.data._pendingPersistPromise);
                    const stored = await authoritative(page, recovered);
                    if (recovered) {
                        const probe = await page.evaluate(() => ({ snapshots: window.__coachPersist.snapshots, recovery: window.__solRecoveredBoot() }));
                        assert.deepEqual(probe.snapshots, [false, true], JSON.stringify({ label, probe, workingCount: stored.rows.length }));
                        const fixed = await page.evaluate(async () => (await window.adviceCollections.getAll()).map(row => row.id));
                        assert.deepEqual(fixed, [fixedSentinel], label);
                    }
                    verifyRows(stored.rows, snapshot.health.aiAdviceChat, label);
                    for (let reopen = 1; reopen <= 2; reopen++) {
                        await page.close();
                        page = await openCoach(context, recovered, errors);
                        if (size.width > 800 && reopen === 2) await page.setViewportSize({ width: 1180, height: 820 });
                        await page.getByText(answer, { exact: true }).waitFor();
                        verifyRows((await authoritative(page, recovered)).rows, snapshot.health.aiAdviceChat, label);
                    }
                    if (recovered && size.width === 390) {
                        // The already-open coach stays bound to its old snapshot.
                        assert.ok((await updateRecoveryFromAnotherTab(context, false)).ok);
                        const newer = await authoritative(page, true);
                        await staleCoachSend(page, 'stale_revision');
                        assert.deepEqual(await authoritative(page, true), newer);
                        assert.equal(newer.rehabWeekly[0].actions[0].status, 'stopped');
                        assert.ok((await updateRecoveryFromAnotherTab(context, true)).ok);
                        const next = await authoritative(page, true);
                        await staleCoachSend(page, 'stale_domain');
                        assert.deepEqual(await authoritative(page, true), next);
                        assert.equal(next.rehabWeekly[0].actions[0].status, 'stopped');
                        const fixedAfterRejection = await page.evaluate(async () => (await window.adviceCollections.getAll()).map(row => row.id));
                        assert.deepEqual(fixedAfterRejection, [fixedSentinel], label);
                    }
                    assert.deepEqual(errors, [], label);
                    assert.deepEqual(outside, [], label);
                } finally { await context.close(); }
            }
        }
    } finally { await browser.close(); }
});
