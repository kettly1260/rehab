// @ts-nocheck
import assert from 'node:assert/strict';
import { tapProfileEntry } from './helpers/tide-profile-nav.mjs';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { once } from 'node:events';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { syntheticHeicBase64 } from './fixtures/goal-synthetic-heic.mjs';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
    '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const syntheticPlan = { custom: { days: 14, feasibility: 'feasible', dailyCal: 1840,
    proteinGoal: 108, carbGoal: 180, fatGoal: 65, deficit: 180 }, tips: ['测试营养建议'] };
const primary = 'https://body-goal-mock.invalid';
const fallback = 'https://body-goal-fallback.invalid';

for (const [width, height] of [[390,844],[1024,768]]) {
    test('body goal private photos ' + width + ': upload preview, pinned model, no search/archive, cancel and leave', { timeout: 65_000 }, async () => {
        const server = createServer((req, res) => {
            const f = path.resolve(root, new URL(req.url, 'http://localhost').pathname.slice(1) || 'index.html');
            const rel = path.relative(root, f);
            if (rel.startsWith('..') || path.isAbsolute(rel) || !existsSync(f) || !statSync(f).isFile()) return res.writeHead(404).end();
            res.setHeader('content-type', MIME[path.extname(f)] || 'application/octet-stream'); createReadStream(f).pipe(res);
        });
        server.listen(0, '127.0.0.1'); await once(server, 'listening');
        const origin = 'http://127.0.0.1:' + server.address().port;
        const { browser } = await launchAuditBrowser(chromium);
        const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: true, serviceWorkers: 'block' });
        const posts = [], outside = [], errors = [];
        let shouldHang = false, release;
        await ctx.route('**/*', async route => {
            const req = route.request(), url = new URL(req.url());
            if (url.origin === origin) return route.continue();
            if (url.origin === primary && url.pathname === '/v1/chat/completions') {
                const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
                if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
                posts.push(req.postDataJSON());
                if (shouldHang) { await new Promise(resolve => { release = resolve; }); return route.abort().catch(() => {}); }
                return route.fulfill({ headers, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content: JSON.stringify(syntheticPlan) }, finish_reason: 'stop' }] }) });
            }
            if (['xhr','fetch'].includes(req.resourceType())) outside.push(url.origin);
            return route.abort().catch(() => {});
        });
        const page = await ctx.newPage(); page.setDefaultTimeout(12000);
        page.on('pageerror', e => errors.push(e.message));
        try {
            await page.goto(origin + '/index.html#/profile');
            await page.waitForFunction(() => window.data?._readyState === 'ready' && window.data._storageMode === 'idb');
            await tapProfileEntry(page, 'goals');
            const form = page.locator('[data-tide-goals]');
            await form.waitFor();
            await page.evaluate(async ({primary,fallback}) => {
                await window.data.ensureAiRuntime();
                const { ai, data } = window;
                ai.cfg.enabled = true;
                ai.cfg.profiles = [
                    { id: 'mock', name: '私密测试连接', provider: 'openai', baseUrl: primary + '/v1', model: 'mock-vision' },
                    { id: 'mock-fallback', name: '备用', provider: 'openai', baseUrl: fallback + '/v1', model: 'mock-other' }
                ];
                ai.cfg.activeProfileId = 'mock';
                ai.keyMap = { mock: 'synthetic-unused', 'mock-fallback': 'synthetic-unused' };
                ai.models = [
                    { id: 'mock-text', profileId: 'mock', capabilities: { text: true, vision: false } },
                    { id: 'mock-vision', profileId: 'mock', capabilities: { text: true, vision: true, webSearch: true } },
                    { id: 'mock-other', profileId: 'mock-fallback', capabilities: { text: true, vision: true } }
                ];
                ai.cfg.taskRoutes = { 'goal.body': { primary: { profileId: 'mock', modelId: 'mock-text' },
                    fallbacks: [{ profileId: 'mock-fallback', modelId: 'mock-other' }], fallbackMode: 'automatic', network: { mode: 'required' } } };
                window.dispatchEvent(new CustomEvent('ai:task-route-changed', { detail: { taskId: 'goal.body' } }));
            }, {primary,fallback});
            await form.locator('#planCurrentWeight').fill('70');
            await form.locator('#planTargetWeight').fill('69.8');
            await form.locator('#planCycleDays').fill('14');
            await form.locator('#planNotes').fill('合成私密补充说明');
            const open = form.getByText('身材照片（可选 · 仅本次）', { exact: true });
            await open.click();
            const png = Buffer.from(await page.evaluate(() => {
                const canvas = document.createElement('canvas'); canvas.width = 24; canvas.height = 48;
                const c = canvas.getContext('2d'); c.fillStyle = '#fd8833'; c.fillRect(0,0,24,48);
                return canvas.toDataURL('image/png').split(',')[1];
            }), 'base64');
            const heic = Buffer.from(syntheticHeicBase64, 'base64');
            const fixture = angle => angle === '正面'
                ? {name:'SYNTHETIC-PRIVATE-NAME.HEIC',mimeType:'application/octet-stream',buffer:heic}
                : angle === '侧面' ? {name:'SYNTHETIC-PRIVATE-NAME.heif',mimeType:'image/heif',buffer:heic}
                : {name:'SYNTHETIC-PRIVATE-NAME.png',mimeType:'image/png',buffer:png};
            const attach = async angle => {
                await form.getByLabel('上传' + angle + '照片', { exact: true })
                    .setInputFiles(fixture(angle));
                await form.getByAltText(angle + '照片预览').waitFor({ state: 'visible' });
            };
            assert.match(await form.getByLabel('上传正面照片').getAttribute('accept'), /image\/heic,image\/heif,\.heic,\.heif/);
            await form.getByLabel('上传正面照片').setInputFiles({name:'corrupt.HEIC',mimeType:'image/heic',buffer:Buffer.from('not an image')});
            await form.locator('#planPhotoStatus').filter({hasText:'读取失败'}).waitFor();
            assert.equal(posts.length,0);
            if(width===390) {
                // Real fallback decoder request fails once, then must load again.
                const decoderUrl = origin + '/assets/heic2any.min.js';
                await ctx.route(decoderUrl, route=>route.abort(),{times:1});
                await form.getByLabel('上传正面照片').setInputFiles(fixture('正面'));
                await form.locator('#planPhotoStatus').filter({hasText:'读取失败'}).waitFor();
                assert.equal(await page.locator('script[data-heic2any]').count(),0);
                assert.equal(posts.length,0);
            }
            await attach('正面'); await attach('侧面'); await attach('背面');
            const dimensions=await form.getByAltText('正面照片预览').evaluate(async img=>{await img.decode();return [img.naturalWidth,img.naturalHeight]});
            assert.deepEqual(dimensions,[96,64], 'HEIF irot applied before private JPEG encoding');
            assert.equal(await page.locator('script[data-heic2any]').count(),1);
            assert.equal(await page.evaluate(()=>window.ai._lastHeicTranscodeMeta?.outputName?.includes('SYNTHETIC-PRIVATE-NAME')||false),false);
            assert.equal(posts.length, 0);
            assert.equal(await form.getByRole('button', { name: 'AI 分析并发送照片（3）' }).isDisabled(), true);
            assert.match(await form.locator('#planPhotoRoute').innerText(), /未确认支持图片/);
            await form.getByRole('button', { name: '移除侧面' }).click();
            await form.getByAltText('侧面照片预览').waitFor({ state: 'hidden' });
            await page.evaluate(() => {
                window.ai.cfg.taskRoutes['goal.body'].primary.modelId = 'mock-vision';
                window.dispatchEvent(new CustomEvent('ai:task-route-changed', { detail: { taskId: 'goal.body' } }));
            });
            await form.getByRole('button', { name: 'AI 分析并发送照片（2）' }).waitFor({ state: 'visible' });
            assert.match(await form.locator('#planPhotoRoute').innerText(), /私密测试连接.*mock-vision/);
            await attach('侧面');
            assert.equal(posts.length, 0);
            const preArchive = await page.evaluate(async () => {
                const { blob } = await window.backup.buildArchive();
                return new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).text();
            });
            assert.doesNotMatch(preArchive, /SYNTHETIC-PRIVATE-NAME|data:image|body-photo\.jpg|bodyPhotos/);
            await form.getByRole('button', { name: 'AI 分析并发送照片（3）' }).click();
            await form.locator('#planPreview').waitFor();
            assert.equal(posts.length, 1);
            assert.equal(posts[0].model, 'mock-vision');
            assert.equal('tools' in posts[0], false);
            assert.equal('plugins' in posts[0], false);
            const content = posts[0].messages.at(-1).content;
            assert.equal(content.filter(c => c.type === 'image_url').length, 3);
            assert.ok(content.filter(c => c.type === 'image_url').every(c => c.image_url.url.startsWith('data:image/jpeg;base64,/9j/')));
            assert.match(content[0].text, /正面、侧面、背面.*定性参考/);
            assert.match(content[0].text, /不得推断精确体脂率/);
            assert.doesNotMatch(content[0].text, /SYNTHETIC-PRIVATE-NAME/);
            assert.equal(await form.getByAltText('正面照片预览').isVisible(), false);
            const after = await page.evaluate(async () => {
                const { blob } = await window.backup.buildArchive();
                const archive = await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).text();
                return archive + JSON.stringify(localStorage);
            });
            assert.doesNotMatch(after, /SYNTHETIC-PRIVATE-NAME|data:image\/jpeg|body-photo\.jpg|bodyPhotos/);
            await form.getByText('身材照片（可选 · 仅本次）', { exact: true }).click();
            await attach('正面');
            shouldHang = true;
            const pendingRequest = page.waitForRequest(req => req.method() === 'POST' && req.url() === primary + '/v1/chat/completions');
            await form.getByRole('button', { name: 'AI 分析并发送照片（1）' }).click();
            await pendingRequest;
            await page.waitForFunction(() => !!window.data._bodyPending);
            await form.getByRole('button', { name: '取消本次照片分析' }).click();
            await page.waitForFunction(() => !window.data._bodyPending);
            release?.();
            assert.equal(await form.getByAltText('正面照片预览').isVisible(), false);
            await attach('背面');
            await page.getByRole('button', { name: '返回我的', exact: true }).click();
            await tapProfileEntry(page, 'goals'); await form.waitFor();
            await form.getByText('身材照片（可选 · 仅本次）', { exact: true }).click();
            assert.equal(await form.getByAltText('背面照片预览').isVisible(), false);
            await page.reload();
            await form.waitFor();
            assert.equal(await form.getByAltText('背面照片预览').isVisible(), false);
            assert.equal(posts.length, 2);
            assert.deepEqual(outside, []);
            assert.deepEqual(errors, []);
        } finally { release?.(); await ctx.close(); await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    });
}
