// @ts-nocheck
/* global theme */
import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const evidenceRoot = path.join(root, '.tmp', 'v7-profile');

async function freePort() {
    return await new Promise((resolve, reject) => {
        const server = net.createServer();
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const address = server.address();
            server.close(() => resolve(typeof address === 'object' && address ? address.port : 0));
        });
    });
}

async function startServer() {
    const server = createServer(async (req, res) => {
        try {
            const rawUrl = new URL(req.url || '/', 'http://127.0.0.1');
            const pathname = decodeURIComponent(rawUrl.pathname === '/' ? '/index.html' : rawUrl.pathname);
            const resolved = path.resolve(root, `.${pathname}`);
            const info = await stat(resolved);
            if (!resolved.startsWith(root) || !info.isFile()) throw new Error('not found');
            const type = resolved.endsWith('.html') ? 'text/html; charset=utf-8'
                : resolved.endsWith('.js') || resolved.endsWith('.mjs') ? 'text/javascript; charset=utf-8'
                    : resolved.endsWith('.css') ? 'text/css; charset=utf-8' : 'application/octet-stream';
            res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
            createReadStream(resolved).pipe(res);
        } catch {
            res.writeHead(404);
            res.end('Not found');
        }
    });
    const port = await freePort();
    await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
    return { server, url: `http://127.0.0.1:${port}/index.html` };
}

test('V7 Profile exposes the full settings inventory and preserves nested back navigation', async () => {
    await mkdir(evidenceRoot, { recursive: true });
    const http = await startServer();
    const pw = await import('playwright');
    const { browser } = await launchAuditBrowser(pw.chromium);
    try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
        const page = await context.newPage();
        const errors = [];
        page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
        await page.goto(`${http.url}#/profile`, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForFunction(() => document.querySelector('#profile.v7-feature-profile') && window.rehabV7?.lifecycle?.activeId === 'profile', null, { timeout: 45000 });
        await page.waitForFunction(() => typeof window.data?.openProfileModal === 'function');

        await page.evaluate(() => {
            const today = window.data.logicalDateKey();
            window.data.db.profile = { ...(window.data.db.profile || {}), name: 'R', height: 175 };
            window.data.db.health.weights = [{ id: 'v7-profile-weight', date: today, weight: 69.9, updatedAt: 10 }];
            window.data.db.history = [0, 1, 2].map((index) => ({
                id: `v7-profile-history-${index}`,
                sessionId: `v7-session-${index}`,
                date: `${today} 1${index}:00`,
                duration: 1800,
                type: 'strength',
                actions: [],
                updatedAt: index + 1
            }));
            window.data.db.dailyPlans = [{
                id: 'v7-profile-rehab-plan',
                date: today,
                type: 'rehab',
                title: '康复计划',
                items: [{
                    id: 'v7-profile-item',
                    name: '肩部活动',
                    status: 'done',
                    feedback: { painScore: 2, doneAt: Date.now() }
                }],
                updatedAt: Date.now()
            }];
            window.data.renderProfilePage();
        });
        await page.waitForFunction(() => document.querySelector('#profile .v7-profile-home')?.textContent?.includes('69.9'));

        const home = await page.evaluate(() => {
            const root = document.getElementById('profile');
            if (root) root.scrollTop = root.scrollHeight;
            const footer = document.querySelector('#profile #profileVersionFooter');
            const nav = document.querySelector('.v7-bottom-nav');
            const themeTrigger = document.querySelector('#profile .md-top-app-bar .theme-trigger');
            const out = {
                text: document.querySelector('#profileOverview')?.textContent || '',
                view: root?.dataset.v7ProfileView,
                backdrop: getComputedStyle(document.querySelector('#profile .v7-profile-card')).backdropFilter,
                themeHidden: themeTrigger ? getComputedStyle(themeTrigger).display === 'none' : true,
                statusCardGone: !document.querySelector('#profile .v7-profile-status-card'),
                serviceLabels: [...document.querySelectorAll('#profile .v7-profile-service-row b')].map((node) => node.textContent.trim()),
                identityMetrics: [...document.querySelectorAll('#profile .v7-profile-identity-stats b')].map((node) => node.textContent.trim()),
                healthMetrics: [...document.querySelectorAll('#profile .v7-profile-health-metrics b')].map((node) => node.textContent.trim()),
                overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth,
                bottomClearance: footer && nav ? nav.getBoundingClientRect().top - footer.getBoundingClientRect().bottom : -1
            };
            if (root) root.scrollTop = 0;
            return out;
        });
        assert.equal(home.view, 'home');
        for (const label of ['训练档案', '恢复训练', '健康档案', '训练计划', '目标 & 体型', 'AI 设置与语音', '设备与同步', '外观与偏好', '实验功能', '调试工具', '检测更新']) {
            assert.match(home.text, new RegExp(label));
        }
        assert.equal(home.backdrop, 'none');
        assert.equal(home.themeHidden, true);
        assert.equal(home.statusCardGone, true);
        assert.deepEqual(home.serviceLabels, ['训练计划', '目标 & 体型', 'AI 设置与语音', '设备与同步', '外观与偏好']);
        assert.deepEqual(home.identityMetrics, ['3 次', '3/5 次', '3 次']);
        assert.match(home.healthMetrics[0], /175/);
        assert.match(home.healthMetrics[1], /69\.9/);
        assert.ok(['良好', '数据不足'].includes(home.healthMetrics[2]));
        assert.match(home.text, /2\/10/);
        assert.ok(home.overflow <= 1);
        assert.ok(home.bottomClearance >= 4, `Profile footer/nav overlap=${-home.bottomClearance}`);

        const sameHome = await page.evaluate(() => {
            const overview = document.getElementById('profileOverview');
            const section = overview.querySelector('.v7-profile-home');
            const more = section.querySelector('.v7-profile-more-settings');
            const summary = more.querySelector('summary');
            more.open = true;
            summary.focus({ preventScroll: true });
            window.data.renderProfilePage();
            window.data.renderProfilePage();
            const retained = overview.firstElementChild === section && more.open && document.activeElement === summary;
            more.open = false;
            return retained;
        });
        assert.equal(sameHome, true, 'unchanged home must keep its open disclosure and focused node');

        await page.evaluate(() => window.data.openProfileModal());
        await page.waitForSelector('#profileModal');
        await page.evaluate(() => window.data.closeProfileModal());

        const oldBackRows = await page.evaluate(() => {
            const observer = new MutationObserver(() => {});
            observer.observe(document.getElementById('profile'), { subtree: true, childList: true });
            window.data.setRoutineView('weightloss');
            const rows = observer.takeRecords().flatMap((record) => [...record.addedNodes])
                .filter((node) => node.matches?.('.profile-v6-back-row') || node.querySelector?.('.profile-v6-back-row'));
            observer.disconnect();
            return rows.length;
        });
        assert.equal(oldBackRows, 0, 'must not create even a transient legacy back row after V7 mounts');
        await page.waitForFunction(() => document.querySelector('#profile')?.dataset.v7ProfileView === 'weightloss');
        assert.match(page.url(), /#\/profile\/weightloss$/);

        await page.evaluate(() => window.data.setRoutineView('library'));
        await page.waitForFunction(() => document.querySelector('#profile')?.dataset.v7ProfileView === 'library');
        await page.waitForSelector('#profileContent [data-library-view]');
        const backBtnCheck = await page.evaluate(() => {
            const btn = document.querySelector('#profile .profile-v6-back-btn');
            if (!btn) return null;
            const style = getComputedStyle(btn);
            const rect = btn.getBoundingClientRect();
            return {
                position: style.position,
                overflow: style.overflow,
                width: rect.width,
                height: rect.height
            };
        });
        assert.ok(backBtnCheck);
        assert.equal(backBtnCheck.position, 'relative', 'Back button must have relative positioning to constrain ripple/hover');
        assert.equal(backBtnCheck.overflow, 'hidden', 'Back button must clip overflow');
        assert.ok(backBtnCheck.width <= 37 && backBtnCheck.height <= 37, 'Back button dimensions must stay bounded to circular target');

        await page.goBack({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.querySelector('#profile')?.dataset.v7ProfileView === 'home');

        await page.evaluate(() => window.data.setRoutineView('library'));
        await page.waitForFunction(() => document.querySelector('#profile')?.dataset.v7ProfileView === 'library');
        await page.evaluate(() => window.navStack.requestClose('subtab', 'routine'));
        await page.waitForFunction(() => document.querySelector('#profile')?.dataset.v7ProfileView === 'home');

        await page.evaluate(() => window.data.setRoutineView('ai'));
        await page.waitForFunction(() => document.querySelector('#profile')?.dataset.v7ProfileView === 'ai');
        await page.waitForSelector('#profileSettings [data-settings="ai"]:not(.hidden)');
        assert.equal(await page.locator('#profile .md-top-app-bar .app-title').textContent(), 'AI 设置与语音');
        assert.match(await page.locator('#profileSettings [data-settings="ai"]').textContent(), /语音播报/);
        assert.equal(await page.locator('#profileSettings .ai-task-overrides-fold').evaluate((el) => el.hasAttribute('open')), false);
        await page.evaluate(() => window.searchSettings.open());
        await page.waitForSelector('#searchProviderManager:not(.hidden)');
        await page.evaluate(() => window.searchSettings.close());

        await page.evaluate(() => window.data.setRoutineView('sync'));
        await page.waitForSelector('#profileSettings [data-settings="sync"]:not(.hidden)');
        assert.equal(await page.locator('#profileSettings [data-settings="sync"] button').count() >= 6, true);

        await page.evaluate(() => window.data.setRoutineView('experiments'));
        await page.waitForSelector('#profileSettings [data-settings="experiments"]:not(.hidden)');

        await page.evaluate(() => window.data.setRoutineView('home'));
        await page.evaluate(() => window.workoutVoice.openSettings());
        await page.waitForSelector('#voiceSettingsSheet:not(.hidden)');
        await page.evaluate(() => window.workoutVoice.closeSettings());
        await page.locator('#profile .v7-profile-service-row', { hasText: '外观与偏好' }).click();
        await page.waitForSelector('#themeSheet:not(.hidden)');
        const appearance = await page.evaluate(() => ({
            presets: document.querySelectorAll('#themeSheet [data-theme]').length,
            custom: !!document.querySelector('#themeSheet #themeColorSheet'),
            colorModes: document.querySelectorAll('#themeSheet [data-color-mode]').length,
            monet: !!document.querySelector('#themeSheet .theme-monet'),
            effects: [...document.querySelectorAll('#themeSheet [data-v7-effects-mode]')].map((button) => button.dataset.v7EffectsMode)
        }));
        assert.ok(appearance.presets >= 5);
        assert.equal(appearance.custom, true);
        assert.equal(appearance.colorModes, 3);
        assert.equal(appearance.monet, true);
        assert.deepEqual(appearance.effects, ['full', 'balanced', 'economy']);
        const pickerState = await page.evaluate(() => {
            const picker = document.getElementById('themeColorSheet');
            const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
            let writes = 0;
            Object.defineProperty(picker, 'value', {
                configurable: true,
                get() { return descriptor.get.call(this); },
                set(value) { writes++; descriptor.set.call(this, value); }
            });
            try {
                theme.syncUI();
                return {
                    writes,
                    matchesSeed: picker.value === theme.cfg.seed,
                    wraps: getComputedStyle(document.querySelector('#themeSheet .theme-mode-btn').parentElement).flexWrap
                };
            } finally { delete picker.value; }
        });
        assert.deepEqual(pickerState, { writes: 1, matchesSeed: true, wraps: 'wrap' });
        await page.locator('#themeSheet [data-v7-effects-mode="full"]').click();
        assert.equal(await page.evaluate(() => document.documentElement.dataset.v7Effects), 'full');
        await page.locator('#themeSheet [data-v7-effects-mode="economy"]').click();
        assert.equal(await page.evaluate(() => document.documentElement.dataset.v7Effects), 'economy');
        await page.locator('#themeSheet [data-v7-effects-mode="balanced"]').click();
        assert.equal(await page.evaluate(() => document.documentElement.dataset.v7Effects), 'balanced');
        await page.locator('#themeSheet [data-modal-close]').click();

        await page.evaluate(() => {
            theme.setPreset('green');
            const root = document.getElementById('profile');
            if (root) root.scrollTop = 0;
        });
        await page.waitForTimeout(150);
        await page.screenshot({ path: path.join(evidenceRoot, 'profile-390x844.png'), fullPage: true });
        for (const viewport of [{ width: 820, height: 1180 }, { width: 1180, height: 820 }]) {
            await page.setViewportSize(viewport);
            await page.locator('#profile .v7-profile-service-row', { hasText: '设备与同步' }).tap();
            await page.waitForSelector('#profileSettings [data-settings="sync"]:not(.hidden)');
            assert.equal(await page.locator('#profile .profile-v6-back-btn').count(), 1);
            await page.locator('#profile .v7-profile-top-back').tap();
            await page.locator('#profile .v7-profile-service-row', { hasText: '外观与偏好' }).tap();
            await page.waitForSelector('#themeSheet:not(.hidden)');
            const panel = await page.locator('#themeSheet .theme-sheet-card').boundingBox();
            assert.ok(panel && panel.x >= 0 && panel.x + panel.width <= viewport.width + 1);
            assert.equal(await page.locator('.v7-bottom-nav .nav-item').count(), 5);
            await page.locator('#themeSheet [data-modal-close]').tap();
            await page.waitForSelector('#themeSheet', { state: 'hidden' });
        }
        await page.evaluate(() => window.rehabV7.lifecycle.dispose());
        await page.waitForSelector('#profileOverview .profile-hero');
        assert.equal(await page.locator('#profileOverview .v7-profile-home').count(), 0);
        await page.locator('#profileOverview .setting-row', { hasText: '外观与偏好' }).click();
        await page.waitForSelector('#themeSheet:not(.hidden)');
        assert.deepEqual(errors, []);
        await context.close();
    } finally {
        await browser.close();
        await new Promise((resolve) => http.server.close(resolve));
    }
});
