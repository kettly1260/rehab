// @ts-nocheck
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const origin = 'http://127.0.0.1:38637';
const root = fileURLToPath(new URL('../', import.meta.url));
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
    '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const modelA = 'gpt-4o-mini';
const modelB = 'gpt-4o';
const provider = 'https://coach-mock.invalid';
const mockPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aC9sAAAAASUVORK5CYII=';

test('Coach only-this-turn selection changes exactly one accepted matching network request', { timeout: 110000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        for (const [width, height] of [[390, 844], [820, 1180]]) {
            const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
            try {
                const requests = [], outside = [], errors = [];
                await context.route('**/*', async route => {
                    const req = route.request(), url = new URL(req.url());
                    if (url.origin === provider && url.pathname === '/v1/chat/completions') {
                        const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
                        if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
                        const body = req.postDataJSON();
                        requests.push({ model: body.model, image: JSON.stringify(body.messages).includes('image_url') });
                        const answer = '合成离线回复 ' + requests.length;
                        if (body.stream) {
                            const chunk = JSON.stringify({ choices: [{ index: 0, delta: { content: answer }, finish_reason: 'stop' }] });
                            return route.fulfill({ headers, contentType: 'text/event-stream', body: `data: ${chunk}\n\ndata: [DONE]\n\n` });
                        }
                        return route.fulfill({ headers, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content: answer }, finish_reason: 'stop' }] }) });
                    }
                    if (url.origin !== origin) {
                        if (['xhr', 'fetch'].includes(req.resourceType())) outside.push(url.pathname);
                        return route.abort();
                    }
                    const file = path.resolve(root, '.' + url.pathname);
                    if (path.relative(root, file).startsWith('..')) return route.abort();
                    try { return route.fulfill({ body: await readFile(file), contentType: mime[path.extname(file)] || 'application/octet-stream' }); }
                    catch { return route.fulfill({ status: 404 }); }
                });
                const page = await context.newPage();
                page.on('pageerror', error => errors.push(error.message));
                page.setDefaultTimeout(12000);
                await context.addInitScript(() => localStorage.setItem('storageVersion', '4'));
                await page.goto(origin + '/index.html#/ai-coach');
                await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'ai-coach' && window.data?._readyState === 'ready');
                await page.evaluate(async ({ modelA, modelB, provider }) => {
                    await window.data.ensureAiRuntime();
                    const { ai, data } = window;
                    ai.cfg.enabled = true;
                    ai.cfg.profiles = [{ id: 'mock', name: '离线测试连接', provider: 'openai', baseUrl: provider + '/v1', model: modelB }];
                    ai.cfg.activeProfileId = 'mock';
                    ai.keyMap = { mock: 'synthetic-unused-key' };
                    ai.models = [modelA, modelB].map((id, i) => ({ id, profileId: 'mock', displayName: i ? '标准路由 B' : '只发一次 A', capabilities: { vision: true } }));
                    ai.cfg.taskRoutes = Object.fromEntries(['advice.chat', 'advice.vision'].map(key => [key, {
                        primary: { profileId: 'mock', modelId: modelB }, fallbackMode: 'manual', network: { mode: 'off' }
                    }]));
                    window.__defaultRoutes = JSON.stringify(ai.cfg.taskRoutes);
                    data.rerenderAdvicePanel();
                }, { modelA, modelB, provider });
                const model = page.locator('.v7-coach-model-entry');
                const modal = page.locator('#tideCoachModels');
                const input = page.locator('#advicePrompt');
                const send = page.locator('#adviceSendBtn');
                const selectOnce = async () => {
                    await model.tap();
                    const once = modal.getByRole('button', { name: '仅本次', exact: true });
                    await once.tap();
                    await modal.getByRole('button', { name: '选择 只发一次 A', exact: true }).tap();
                    await modal.waitFor({ state: 'hidden' });
                    await model.getByText(/仅本次.*只发一次 A/).waitFor();
                };
                const finish = async (index, prompt) => {
                    await input.fill(prompt);
                    await send.tap();
                    await page.waitForFunction(i => !window.data._adviceSending &&
                        window.data.db.health.aiAdviceChat.some(row => row.role === 'assistant' && row.content.includes('合成离线回复 ' + i)), index);
                };
                await selectOnce();
                await page.evaluate(() => {
                    window.__realGate = window.data.checkAiPrescriptionRevision;
                    window.data.checkAiPrescriptionRevision = async () => '离线门禁：本次未发送';
                });
                await input.fill('离线拒绝');
                await send.tap();
                await page.getByText('离线门禁：本次未发送', { exact: true }).first().waitFor();
                assert.deepEqual(requests, []);
                assert.match(await model.innerText(), /仅本次/);
                await page.evaluate(() => { window.data.checkAiPrescriptionRevision = window.__realGate; });
                await finish(1, '离线第一问');
                await finish(2, '离线第二问');
                assert.deepEqual(requests, [{ model: modelA, image: false }, { model: modelB, image: false }]);
                assert.doesNotMatch(await model.innerText(), /仅本次/);
                // Closing the choice does not lose it; explicitly canceling it does.
                await selectOnce();
                await model.tap();
                await modal.getByRole('button', { name: '取消仅本次', exact: true }).tap();
                await modal.getByRole('button', { name: '关闭', exact: true }).tap();
                await modal.waitFor({ state: 'hidden' });
                assert.doesNotMatch(await model.innerText(), /仅本次/);
                // An armed text-task override must never affect a submitted image.
                await selectOnce();
                await page.locator('#adviceImageInput').setInputFiles({ name: 'mock.png', mimeType: 'image/png', buffer: Buffer.from(mockPng, 'base64') });
                await page.waitForFunction(() => window.data._adviceAttachments?.[0]?.status === 'ready');
                assert.doesNotMatch(await model.innerText(), /仅本次/);
                await finish(3, '离线附图问题');
                await finish(4, '离线回到文本');
                assert.deepEqual(requests.slice(2), [{ model: modelB, image: true }, { model: modelA, image: false }]);
                // Image choices belong to their own task and are consumed from the submitted snapshot.
                const pickImage = async () => {
                    await page.locator('#adviceImageInput').setInputFiles({ name: 'mock.png', mimeType: 'image/png', buffer: Buffer.from(mockPng, 'base64') });
                    await page.waitForFunction(() => window.data._adviceAttachments?.[0]?.status === 'ready');
                };
                await pickImage();
                await selectOnce();
                await finish(5, '离线仅本次附图');
                await pickImage();
                await finish(6, '离线默认附图');
                assert.deepEqual(requests.slice(4), [{ model: modelA, image: true }, { model: modelB, image: true }]);
                // The accepted send owns its captured target; a newer choice survives the asynchronous gate.
                await selectOnce();
                await page.evaluate(() => {
                    window.data.checkAiPrescriptionRevision = () => new Promise(resolve => { window.__completeGate = resolve; });
                });
                await input.fill('离线路由竞争');
                await send.tap();
                await page.waitForFunction(() => typeof window.__completeGate === 'function');
                await page.evaluate(modelId => {
                    window.data.checkAiPrescriptionRevision = window.__realGate;
                    window.data.adviceModelDraft.set('advice.chat', { profileId: 'mock', modelId });
                    window.__completeGate('');
                }, modelB);
                await page.waitForFunction(() => !window.data._adviceSending &&
                    window.data.db.health.aiAdviceChat.some(row => row.role === 'assistant' && row.content.includes('合成离线回复 7')));
                assert.equal(requests[6].model, modelA);
                await model.getByText(/仅本次.*标准路由 B/).waitFor();
                await finish(8, '离线消费新选择');
                assert.equal(requests[7].model, modelB);
                assert.deepEqual(await page.evaluate(() => ({
                    routesIntact: window.__defaultRoutes === JSON.stringify(window.ai.cfg.taskRoutes),
                    replies: window.data.db.health.aiAdviceChat.filter(row => row.role === 'assistant' && !row.pending)
                        .map(row => [row.model, row.temporaryModel]),
                    pending: window.data.adviceModelDraft.get('advice.chat')
                })), { routesIntact: true, replies: [[modelA, true], [modelB, false], [modelB, false], [modelA, true],
                    [modelA, true], [modelB, false], [modelA, true], [modelB, true]], pending: null });
                await selectOnce();
                await model.tap();
                await modal.getByRole('button', { name: '设为默认', exact: true }).tap();
                await modal.getByRole('button', { name: '选择 标准路由 B', exact: true }).tap();
                await modal.waitFor({ state: 'hidden' });
                await model.getByText('标准路由 B', { exact: true }).waitFor();
                assert.equal(await page.evaluate(() => window.ai.getTaskRoute('advice.chat').primary.modelId), modelB);
                await selectOnce();
                await page.reload();
                await model.waitFor();
                await model.tap();
                await modal.waitFor();
                assert.equal(await modal.getByRole('button', { name: '取消仅本次', exact: true }).count(), 0);
                assert.equal(requests.length, 8);
                assert.deepEqual(outside, []);
                assert.deepEqual(errors, []);
            } finally { await context.close(); }
        }
    } finally { await browser.close(); }
});
