// @ts-nocheck
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.woff2': 'font/woff2'
};
const names = ['短测试动作甲', '短测试动作乙'];
const expected = [[names[0], 4], [names[1], 7]];

async function runTouchJourney(browser, origin, viewport) {
    const context = await browser.newContext({ viewport, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (cause) => pageErrors.push(cause.message));
    // Keep the fixture independent of user profiles, providers, and network.
    await context.route('**/*', (route) => {
        return new URL(route.request().url()).origin === origin ? route.continue() : route.fulfill({ status: 204 });
    });
    page.setDefaultTimeout(10_000);
    try {
        const enterWorkout = async () => {
            await page.waitForFunction(() => window.data?._readyState === 'ready' && Boolean(window.rehabV7));
            if (!await page.locator('#workout.active').isVisible()) {
                await page.locator('.nav-item[onclick*="\'workout\'"]').tap();
            }
            await page.waitForFunction(() => document.querySelector('#workout.active.tide-workout .tw-hub') && window.trainingRuntime);
        };
        await page.goto(origin + '/index.html', { waitUntil: 'domcontentloaded' });
        assert.equal(await page.title(), '训练助手');
        await enterWorkout();
        // The app starts on its normal local store and migrates in the background.
        await page.waitForFunction(() => window.data?._storageMode === 'idb' && Boolean(window.storageCollections));

        const workout = page.locator('#workout');
        const setup = page.getByRole('dialog', { name: '手动配置动作' });
        const form = setup.locator('#strengthCard');
        const openSetup = async () => {
            await workout.locator('[data-tw="manage"]').tap();
            await page.getByRole('dialog', { name: '管理本次训练清单' }).getByRole('button', { name: /手动配置动作/ }).tap();
        };
        const closeSetup = () => setup.getByRole('button', { name: '关闭', exact: true }).tap();
        const fillForm = async (name, work) => {
            const fields = { name, sets: 1, reps: 1, work, repRest: 0, actionRest: 0, groupRest: 0 };
            for (const [id, value] of Object.entries(fields)) {
                await form.locator('#' + id).fill(String(value));
            }
        };

        // Every state change here uses a visible production control.
        await openSetup();
        await fillForm(names[0], 4);
        await form.getByRole('button', { name: '存入动作库', exact: true }).tap();
        await closeSetup();
        await workout.locator('[data-v7-workout-editor-toggle]').tap();
        const picker = page.getByTestId('training-action-picker');
        await picker.locator('[data-choice-id]', { hasText: names[0] }).locator('button[data-picker-toggle]').tap();
        await page.getByTestId('training-picker-confirm').tap();
        await workout.locator('.tw-draft-entry', { hasText: names[0] }).waitFor({ state: 'visible' });

        await openSetup();
        await fillForm(names[1], 7);
        await form.locator('button[onclick="data.addAction()"]').tap();
        await closeSetup();
        const workbench = await workout.locator('#currentActionList .tw-draft-entry strong').allTextContents();
        const queueCount = await workout.locator('[data-tw-text="queueTitle"]').textContent();
        const libraryId = await page.evaluate((name) => window.data.db.actions.find((action) => action.libOnly && action.name === name)?.id, names[0]);
        assert.ok(libraryId);

        await workout.locator('#playBtn').tap();
        await page.getByTestId('training-runtime-phase').waitFor({ state: 'visible' });
        const live = await page.evaluate(() => {
            const session = window.trainingRuntime.getSession();
            return {
                runId: session.runId,
                ids: session.draftSnapshot.items.map((item) => item.itemId),
                phases: session.phases.filter((phase) => phase.kind === 'work').map((phase) => [phase.itemName, phase.durationSec])
            };
        });
        assert.deepEqual(live.phases, expected,
            'Tapping Start must actually compile both visible actions in order, not only advertise them in the history');
        assert.match(queueCount, /2 项/);
        assert.deepEqual(workbench, names);

        for (const [name, seconds] of expected) {
            await page.waitForFunction(([action, duration]) => {
                const title = document.querySelector('#workout #subText')?.textContent;
                const time = Number(document.querySelector('#workout #mainTime')?.textContent);
                return title === action && time <= duration && time >= duration - 1;
            }, [name, seconds]);
        }

        await page.waitForFunction((id) => !window.workout?.isPlaying
            && window.data?.db?.history?.some((record) => record.finalizeId === id), live.runId, { timeout: 15_000 });
        const readState = () => page.evaluate(({ runId, libraryId }) => {
            const db = window.data.db;
            const draft = db.workoutDrafts.find((candidate) => candidate.id === 'draft-free' && !candidate.deleted);
            const matches = db.history.filter((record) => record.finalizeId === runId && !record.deleted);
            return {
                draft: draft.items.map((item) => [item.itemId, item.name, item.dose.sets[0].common.setDurationSec]),
                recorded: matches.map((record) => record.actions.map((action) => [action.id, action.name, action.doseV2.sets[0].common.setDurationSec])),
                libraryIntact: db.actions.some((action) => action.libOnly && !action.deleted && action.id === libraryId)
            };
        }, { runId: live.runId, libraryId });
        const expectedItems = expected.map(([name, seconds], index) => [live.ids[index], name, seconds]);
        const finished = { draft: expectedItems, recorded: [expectedItems], libraryIntact: true };
        assert.deepEqual(await readState(), finished, 'Natural completion saves one record with the same action IDs and doses');

        // A history transaction can still be in flight after the finish event.
        // Observe persistence rather than calling save()/flush() from the test.
        await page.waitForFunction(() => !window.data?._dbDirty && !window.data?._pendingPersistPromise);
        const persisted = await page.evaluate(async (id) => {
            const history = await window.storageCollections.getAll();
            return history.filter((record) => record.finalizeId === id && !record.deleted);
        }, live.runId);
        assert.equal(persisted.length, 1, 'Natural save makes the record durable before navigation');
        await page.reload({ waitUntil: 'domcontentloaded' });
        await enterWorkout();
        assert.equal(await page.evaluate(() => window.data._storageMode), 'idb');
        await workout.locator('.tw-draft-entry', { hasText: names[1] }).waitFor({ state: 'visible' });
        assert.deepEqual(await readState(), finished, 'Draft and single completion survive a cold page reload');
        assert.deepEqual(await workout.locator('#currentActionList .tw-draft-entry strong').allTextContents(), names);
        const width = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
        assert.equal(width.scroll, width.client, 'Training page must not overflow horizontally');
        assert.deepEqual(pageErrors, []);
    } finally {
        await context.close();
    }
}

const server = createServer((request, response) => {
    if (!request.url?.startsWith('/')) return response.writeHead(400).end();
    const { pathname } = new URL(request.url, 'http://localhost');
    const rel = pathname === '/' ? 'index.html' : pathname.slice(1);
    const fullPath = path.resolve(root, rel);
    const relative = path.relative(root, fullPath);
    if (relative.startsWith('..') || path.isAbsolute(relative) || !statSync(fullPath, { throwIfNoEntry: false })?.isFile()) {
        return response.writeHead(404).end();
    }
    response.setHeader('Content-Type', MIME[path.extname(fullPath)] || 'application/octet-stream');
    createReadStream(fullPath).pipe(response);
});
let browser, origin;
before(async () => {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = 'http://127.0.0.1:' + server.address().port;
    ({ browser } = await launchAuditBrowser(chromium));
});
after(async () => {
    try {
        await browser?.close();
    } finally {
        if (server.listening) {
            server.closeAllConnections();
            await new Promise((resolve) => server.close(resolve));
        }
    }
});
for (const [width, height] of [[390, 844], [820, 1180], [1180, 820]]) {
    test('Sol touch ' + width + '×' + height + ': manual add, ordered countdown, completion and reload', { timeout: 40_000 },
        () => runTouchJourney(browser, origin, { width, height }));
}
