// @ts-nocheck
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { syntheticHeicBase64 } from './fixtures/goal-synthetic-heic.mjs';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const base = process.env.TIDE_COACH_ATTACH_ORIGIN || 'http://127.0.0.1:38619';
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
    '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lzkAAAAASUVORK5CYII=', 'base64');

test('Tide Coach drawer shows only local attachment state and uses real pickers and removal', { timeout: 65000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    const cache = new Map();
    try {
        for (const [width, height] of [[390, 844], [820, 1180]]) {
            const ctx = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
            try {
                const external = [], errors = [];
                await ctx.route('**/*', async route => {
                    const req = route.request();
                    const url = new URL(req.url());
                    if (url.origin !== base) {
                        if (['fetch', 'xhr'].includes(req.resourceType())) external.push(url.origin);
                        return route.abort();
                    }
                    if (process.env.TIDE_COACH_ATTACH_ORIGIN) return route.continue();
                    const filename = path.resolve(root, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
                    if (path.relative(root, filename).startsWith('..')) return route.abort();
                    try {
                        if (!cache.has(filename)) cache.set(filename, await readFile(filename));
                        return route.fulfill({ body: cache.get(filename), contentType: mime[path.extname(filename)] || 'application/octet-stream' });
                    } catch { return route.fulfill({ status: 404 }); }
                });
                await ctx.addInitScript(() => localStorage.setItem('storageVersion', '4'));
                const page = await ctx.newPage();
                page.setDefaultTimeout(8000);
                page.on('pageerror', err => errors.push(err.message));
                await page.goto(base + '/#/ai-coach');
                await page.waitForFunction(()=>window.rehabV7?.lifecycle?.activeId==='ai-coach'&&window.data?._readyState==='ready'&&document.getElementById('adviceAttachButton')?.getAttribute('aria-label')==='添加图片或文件附件');
                const trigger = page.locator('#adviceAttachButton');
                const dialog = page.getByRole('dialog', { name: '附件与读取状态' });
                const open = async () => { await trigger.tap(); await dialog.waitFor(); };
                const pick = async (name, files) => {
                    const picker = page.waitForEvent('filechooser');
                    await dialog.getByRole('button', { name, exact: true }).tap();
                    await (await picker).setFiles(files);
                    await dialog.waitFor({ state: 'hidden' });
                    await page.waitForFunction(() => window.navStack?.top?.()?.id !== 'tideCoachAttachments' && !window.navStack?._suppress);
                };
                await open();
                assert.match(await dialog.getByRole('status').innerText(), /0\/4/);
                await dialog.getByText('当前没有附件。').waitFor();
                assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
                await pick('添加文件', [
                    { name: 'long-fixture.txt', mimeType: 'text/plain', buffer: Buffer.from('正文起点\n' + '甲'.repeat(52000)) },
                    { name: 'metadata-only.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7\n正文绝不应显示') }
                ]);
                await page.waitForFunction(() => window.data._adviceAttachments?.length === 2 && window.data._adviceAttachments.every(a => a.status === 'ready'));
                await open();
                assert.match(await dialog.getByRole('status').innerText(), /2\/4.*50[,.]000/);
                await dialog.getByText(/正文已截断/).waitFor();
                await dialog.getByText(/仅文件信息，未读取正文/).waitFor();
                assert.equal(await dialog.getByText('正文绝不应显示').count(), 0);
                await dialog.getByText('查看正文节选（本机）').tap();
                const excerpt = dialog.locator('code');
                assert.match(await excerpt.innerText(), /^正文起点/);
                assert.equal((await excerpt.innerText()).length, 721);
                await pick('添加图片', { name: 'synthetic.png', mimeType: 'image/png', buffer: png });
                await page.waitForFunction(() => window.data._adviceAttachments?.some(a => a.kind === 'image' && a.status === 'ready'));
                await open();
                await dialog.getByText(/图片已就绪/).waitFor();
                await pick('添加图片',{name:'broken.HEIC',mimeType:'application/octet-stream',buffer:Buffer.from('not a valid HEIC')});
                await page.waitForFunction(()=>window.data._adviceAttachments.some(a=>a.name==='broken.HEIC'&&a.status==='failed'));
                await open();
                await dialog.getByRole('button',{name:'移除附件：broken.HEIC'}).tap();
                await pick('添加图片',{name:'actual.heif',mimeType:'image/heif',buffer:Buffer.from(syntheticHeicBase64,'base64')});
                await page.waitForFunction(()=>window.data._adviceAttachments.some(a=>a.name==='actual.heif'&&a.status==='ready'&&a.thumb.startsWith('data:image/jpeg')));
                await open();
                await dialog.getByRole('button',{name:'移除附件：actual.heif'}).tap();

                await dialog.getByRole('button', { name: '移除附件：metadata-only.pdf' }).tap();
                assert.match(await dialog.getByRole('status').innerText(), /2\/4/);
                assert.equal(await dialog.getByText('metadata-only.pdf', { exact: true }).count(), 0);
                await dialog.getByRole('button', { name: '关闭附件' }).tap();
                await dialog.waitFor({ state: 'hidden' });
                await page.waitForFunction(() => document.activeElement?.id === 'adviceAttachButton');
                assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
                assert.deepEqual(await page.evaluate(() => window.data._adviceAttachments.map(a => a.name)), ['long-fixture.txt', 'synthetic.png']);
                assert.deepEqual(errors, []);
                assert.deepEqual(external, []);
            } finally { await ctx.close(); }
        }
    } finally { await browser.close(); }
});
