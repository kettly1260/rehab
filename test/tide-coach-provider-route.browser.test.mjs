import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const origin = 'http://127.0.0.1:38568';
const mime = new Map([
    ['.html', 'text/html; charset=utf-8'], ['.js', 'text/javascript'], ['.mjs', 'text/javascript'],
    ['.css', 'text/css'], ['.json', 'application/json'], ['.woff2', 'font/woff2'], ['.svg', 'image/svg+xml']
]);

test('Coach supplier shortcut uses the actual Profile detail and single production manager', { timeout: 36000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        const context = await browser.newContext({
            viewport: { width: 531, height: 1000 }, isMobile: true, hasTouch: true, serviceWorkers: 'block'
        });
        const external = [];
        await context.route('**/*', async route => {
            const url = new URL(route.request().url());
            if (url.origin !== origin) {
                if (route.request().resourceType() !== 'script' || !/kaspersky/i.test(url.hostname)) external.push(url.hostname);
                return route.abort();
            }
            const file = path.resolve(root, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
            if (path.relative(root, file).startsWith('..')) return route.abort();
            try {
                return route.fulfill({ body: await readFile(file), contentType: mime.get(path.extname(file)) || 'application/octet-stream' });
            } catch {
                return route.fulfill({ status: 404, body: 'Not found' });
            }
        });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(origin + '/index.html#/today', { waitUntil: 'domcontentloaded' });
        await page.locator('#todayTideRoot[data-tide-today-ready="true"]').waitFor();
        await page.locator('.nav-item[data-v7-page="ai-coach"]').tap();
        await page.getByRole('button', { name: '更多操作', exact: true }).tap();
        await page.locator('#tc-more').getByRole('button', { name: '供应商设置', exact: true }).tap();
        const profile = page.locator('#profileTideRoot');
        await profile.getByRole('heading', { name: 'AI 供应商与模型', exact: true }).first().waitFor();
        assert.equal(new URL(page.url()).hash, '#/profile/ai');
        const room = profile.locator('[data-tide-provider-room]');
        await room.waitFor();
        assert.equal(await profile.locator('[data-profile-launcher="ai-providers"]').count(), 0);
        const trigger = room.locator('#pfAddProviderBtn');
        await trigger.tap();
        const manager = page.locator('#aiProviderManager');
        await manager.waitFor({ state: 'visible' });
        assert.equal(await manager.count(), 1);
        assert.equal(await page.locator('#searchProviderManager:visible').count(), 0);
        await page.goBack();
        await manager.waitFor({ state: 'hidden' });
        await trigger.waitFor({ state: 'visible' });
        await page.waitForFunction(() => document.activeElement?.id === 'pfAddProviderBtn');
        assert.equal(new URL(page.url()).hash, '#/profile/ai');
        assert.deepEqual(external, []);
        assert.deepEqual(errors, []);
        await context.close();
    } finally {
        await browser.close();
    }
});
