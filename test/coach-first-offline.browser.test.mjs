// @ts-nocheck
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, readFile } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { prepareWebRelease } from '../scripts/prepare-web-release.mjs';
import { startCoachPreview } from '../scripts/serve-coach-preview.mjs';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = process.env.REHAB_BROWSER_DEPS
    ? createRequire(path.resolve(process.env.REHAB_BROWSER_DEPS))
    : createRequire(import.meta.url);

test('Coach cold-starts offline from a fresh Today-only install and displays saved local history', { timeout: 65000 }, async () => {
    const scratch = path.join(root, '.tmp');
    await mkdir(scratch, { recursive: true });
    const stage = await mkdtemp(path.join(scratch, 'coach-offline-'));
    const resolvedScratch = await realpath(scratch);
    const resolvedStage = await realpath(stage);
    assert.equal(path.dirname(resolvedStage), resolvedScratch);
    let browser, preview;
    try {
        const staged = path.join(stage, 'public');
        await prepareWebRelease(root, staged);
        const sw = await readFile(path.join(staged, 'sw.js'), 'utf8');
        const cacheName = sw.match(/const CACHE = ['"]([^'"]+)['"]/)?.[1];
        assert.ok(cacheName);
        const releaseVersion = cacheName.slice('training-assistant-v'.length);
        preview = await startCoachPreview(staged);
        const { chromium } = require('playwright');
        ({ browser } = await launchAuditBrowser(chromium));
        const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'allow' });
        const cdpFailures = [];
        const external = [];
        await ctx.route(url => url.origin !== preview.origin, route => {
            if (['fetch','xhr'].includes(route.request().resourceType())) external.push(route.request().url());
            return route.abort();
        });
        await ctx.addInitScript(origin => {
            if (location.origin !== origin || localStorage.getItem('offline-coach-fixture-seeded')) return;
            localStorage.setItem('offline-coach-fixture-seeded', '1');
            localStorage.setItem('storageVersion', '4');
            const start = Date.now() - 60000;
            localStorage.setItem('rehab_pro_universal_db', JSON.stringify({
                schemaVersion: 1, lastModified: start, actions: [], routines: [], history: [],
                health: { aiAdviceChat: [
                    { id: 'qa-offline-question', role: 'user', content: 'Offline fixture question' },
                    { id: 'qa-offline-answer', role: 'assistant', content: 'Offline fixture local history' }
                ].map((row, i) => ({ ...row, at: new Date(start + i * 1000).toISOString(), updatedAt: start + i * 1000 })) }
            }));
        }, preview.origin);
        const today = await ctx.newPage();
        const todayLoadedCoach = [];
        today.on('response', response => {
            const request = response.request();
            if (request.resourceType() === 'script' && ['advice-panel.js', 'tide-conversations.js', 'session-data.js', 'coach-paged-list.js'].includes(new URL(request.url()).pathname.split('/').at(-1))) {
                todayLoadedCoach.push(request.url());
            }
        });
        await today.goto(preview.url('today'), { waitUntil: 'domcontentloaded' });
        await today.locator('#todayTideRoot[data-tide-today-ready="true"]').waitFor();
        await today.waitForFunction(() => Boolean(navigator.serviceWorker.controller), undefined, { timeout: 22000 });
        const readiness = await today.evaluate(async version => {
            const cache = await caches.open('training-assistant-v' + version);
            return Boolean(await cache.match('__release_ready__?v=' + version));
        }, releaseVersion);
        assert.ok(readiness, 'the worker must mark its release prepared before first activation');
        assert.deepEqual(todayLoadedCoach, [], 'no online Coach page-use of the lazy history path');
        assert.equal(await today.locator('#ai-coach.active').count(), 0, 'Coach was not visited');
        const prefetched = await today.evaluate(async ({version, paths}) => {
            const cache = await caches.open('training-assistant-v' + version);
            return Promise.all(paths.map(async id => [id, Boolean(await cache.match(id))]));
        }, { version: releaseVersion, paths: [
            'advice-panel.js?v=' + releaseVersion, 'src/features/coach/tide-conversations.js',
            'src/features/coach/session-data.js', 'storage/coach-index-read.js', 'src/features/coach/coach-paged-list.js',
            'src/features/coach/turn-persistence.js', 'storage/working-row-commit.js',
            'storage/staged-snapshot.js', 'storage/staged-facade.js',
            'storage/migration-handoff.js', 'storage/legacy-migration-native.js',
            'lib/virtual-core.umd.js?v=' + releaseVersion
        ] });
        for (const [id, present] of prefetched) assert.equal(present, !id.includes('virtual-core'), id);
        await today.close();
        preview.disconnect(); // independently remove network even if a worker bypasses Playwright emulation
        await ctx.setOffline(true);
        const coach = await ctx.newPage();
        coach.on('pageerror', error => cdpFailures.push(error.message));
        coach.on('requestfailed', request => cdpFailures.push(new URL(request.url()).pathname + ': ' + request.failure()?.errorText));
        await coach.goto(preview.url('ai-coach?range=week'), { waitUntil: 'domcontentloaded' });
        await coach.locator('#ai-coach.active').waitFor();
        await coach.getByText('Offline fixture local history', { exact: true }).waitFor();
        assert.equal(await coach.evaluate(() => navigator.onLine), false);
        assert.equal(await coach.evaluate(() => Boolean(navigator.serviceWorker.controller)), true);
        // First Coach send's durable helper and native row transaction are
        // available from the actual worker-controlled offline release.
        assert.deepEqual(await coach.evaluate(async()=>{const [turn,row,stage,handoff]=await Promise.all([import('/src/features/coach/turn-persistence.js'),import('/storage/working-row-commit.js'),import('/storage/staged-snapshot.js'),import('/storage/migration-handoff.js')]);return [typeof turn.createCoachTurnPersistence,typeof row.commitWorkingRows,typeof stage.prepareSyncStorage,typeof handoff.runStorageMigration];}), ['function','function','function','function']);
        assert.deepEqual(cdpFailures, []);
        assert.deepEqual(external, []);
        console.log('Offline Coach on isolated preview ' + preview.id + '; unchanged release v' + releaseVersion);
        await ctx.close();
    } finally {
        await browser?.close();
        await preview?.close();
        await rm(resolvedStage, { recursive: true, force: true });
    }
});
