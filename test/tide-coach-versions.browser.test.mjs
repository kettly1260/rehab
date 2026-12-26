// @ts-nocheck
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const origin = 'http://127.0.0.1:38518';
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
    '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const cache = new Map();

test('Reply versions live at the top and still use the saved copy, pin and delete actions', { timeout: 55000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    const output = path.join(root, '.tmp', 'tide-coach');
    await mkdir(output, { recursive: true });
    try {
        for (const [width, height] of [[390, 844], [820, 1180]]) {
            const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true,
                reducedMotion: 'reduce', serviceWorkers: 'block' });
            try {
                const outside = [], errors = [];
                await context.route('**/*', async route => {
                    const url = new URL(route.request().url());
                    const file = path.resolve(root, '.' + url.pathname);
                    if (url.origin !== origin || path.relative(root, file).startsWith('..')) {
                        if (['fetch', 'xhr'].includes(route.request().resourceType())) outside.push(url.origin);
                        return route.abort();
                    }
                    try {
                        if (!cache.has(file)) cache.set(file, await readFile(file));
                        return route.fulfill({ body: cache.get(file), contentType: mime[path.extname(file)] || 'application/octet-stream' });
                    } catch { return route.fulfill({ status: 404 }); }
                });
                await context.addInitScript(() => {
                    localStorage.setItem('storageVersion', '4');
                    const start = Date.now() - 60000;
                    const records = [
                        { id: 'versions-q', role: 'user', content: '用同一份离线数据核对回答版本。' },
                        { id: 'versions-v1', role: 'assistant', content: '这是离线验收的第一版回答。', model: '合成模型一',
                            replyToId: 'versions-q', versionIdx: 1, versionActive: false },
                        { id: 'versions-v2', role: 'assistant', content: '这是离线验收的第二版回答。', model: '合成模型二',
                            replyToId: 'versions-q', versionIdx: 2, versionActive: true, versionPinned: true },
                        { id: 'versions-solo', role: 'assistant', content: '这条对话没有其他版本。' }
                    ].map((row, i) => ({ ...row, at: new Date(start + i * 1000).toISOString(), updatedAt: start + i * 1000 }));
                    localStorage.setItem('rehab_pro_universal_db', JSON.stringify({
                        schemaVersion: 1, lastModified: start, actions: [], routines: [], history: [],
                        health: { aiAdviceChat: records }
                    }));
                    Object.defineProperty(navigator, 'clipboard', { configurable: true,
                        value: { writeText: async text => { window.__coachCopied = text; } } });
                });
                const page = await context.newPage();
                page.setDefaultTimeout(7500);
                page.on('pageerror', error => errors.push(error.message));
                await page.goto(origin + '/index.html#/ai-coach?range=week');
                const reply = id => page.locator('[data-advice-id="versions-' + id + '"]');
                const heading = bubble => bubble.locator('.advice-bubble-head').getByRole('group', { name: '回答版本' });
                const v2 = reply('v2'), v1 = reply('v1');
                await heading(v2).waitFor();
                assert.equal(await heading(v2).locator('.advice-version-label').textContent(), '2/2');
                assert.equal(await heading(v2).getByRole('button', { name: '取消星标版本' }).getAttribute('aria-pressed'), 'true');
                assert.equal(await reply('solo').getByRole('group', { name: '回答版本' }).count(), 0);
                await page.waitForFunction(() => {
                    const card = document.querySelector('[data-advice-id="versions-v2"]');
                    const buttons = [...(card?.querySelectorAll('.advice-bubble-head .advice-version-btn') || [])];
                    const body = card?.querySelector('.advice-bubble-content')?.getBoundingClientRect();
                    if (buttons.length !== 3 || !body?.height) return false;
                    return buttons.every(button => {
                        const rect = button.getBoundingClientRect();
                        return rect.width >= 44 && rect.height >= 44 && rect.bottom < body.top;
                    });
                });
                await page.screenshot({ path: path.join(output, `versions-${width}.png`) });
                await heading(v2).getByRole('button', { name: '上一个版本' }).tap();
                await heading(v1).waitFor();
                assert.equal(await heading(v1).locator('.advice-version-label').textContent(), '1/2');
                await heading(v1).getByRole('button', { name: '星标版本', exact: true }).tap();
                await heading(v1).getByRole('button', { name: '取消星标版本' }).waitFor();
                const stored = async id => await page.evaluate(async id => {
                    await window.loadAppScript('storage/idb-advice-collections');
                    return (await window.adviceCollections.getAll()).find(row => row.id === id);
                }, 'versions-' + id);
                await page.waitForFunction(() => window.data.db.health.aiAdviceChat.find(row => row.id === 'versions-v1')?.versionPinned === true);
                await heading(v1).getByRole('button', { name: '下一个版本' }).tap();
                await heading(v2).waitFor();
                assert.equal(await v2.getByRole('button', { name: '消息操作' }).count(), 0);
                await v2.getByRole('button', { name: '复制', exact: true }).tap();
                assert.equal(await page.evaluate(() => window.__coachCopied), '这是离线验收的第二版回答。');
                await v2.getByRole('button', { name: '删除当前版本', exact: true }).tap();
                await v1.waitFor();
                assert.equal(await heading(v1).count(), 0);
                await page.waitForFunction(() => !window.data._pendingPersistPromise && !window.data._dbDirty);
                assert.equal((await stored('v1'))?.versionPinned, true);
                assert.equal((await stored('v2'))?.deleted, true);
                assert.deepEqual(errors, []);
                assert.deepEqual(outside, []);
            } finally { await context.close(); }
        }
    } finally { await browser.close(); }
});
