// @ts-nocheck
import assert from 'node:assert/strict';
import { tapProfileEntry } from './helpers/tide-profile-nav.mjs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };
const pass = 'synthetic-passphrase';
const key = 'synthetic-never-visible-key';

async function openConfig(browser, origin, width, height) {
    const ctx = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    const outbound = [], errors = [];
    await ctx.route('**/*', async route => {
        const request = route.request(), url = new URL(request.url());
        if (url.origin !== origin) {
            if (['fetch', 'xhr'].includes(request.resourceType())) outbound.push(url.origin);
            return route.abort();
        }
        const file = url.pathname.slice(1) || 'index.html';
        if (!file.split('/').every(part => /^[a-z0-9_.-]+$/i.test(part) && !part.startsWith('.'))) return route.fulfill({ status: 404 });
        try {
            return route.fulfill({ contentType: types[path.extname(file)] || 'application/octet-stream', body: await readFile(file) });
        } catch {
            return route.fulfill({ status: 404 });
        }
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(15_000);
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => localStorage.setItem('storageVersion', '4'));
    const ready = () => page.waitForFunction(() => window.data?._readyState === 'ready' && window.data?._aiRuntimeReady);
    await page.goto(origin + '/#/profile');
    await ready();
    const backup = async () => {
        await tapProfileEntry(page, 'backup');
        const room = page.locator('[data-profile-backup]');
        await room.waitFor();
        return room;
    };
    return { ctx, page, backup, ready, errors, outbound };
}

test('encrypted AI restore: secure phone and tablet results, local credential readback and HTTP safety', { timeout: 150_000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        for (const [width, height] of [[390, 844], [820, 1180]]) {
            const { ctx, page, backup, ready, errors, outbound } = await openConfig(browser, 'http://localhost:48629', width, height);
            try {
                assert.equal(await page.evaluate(() => isSecureContext && Boolean(crypto.subtle)), true);
                if (width === 390) {
                    const noCipher = await backup();
                    await noCipher.getByText(/本机没有敏感配置加密包/).waitFor();
                    assert.equal(await noCipher.locator('#pfEncAiDecryptBtn').isDisabled(), true);
                    await page.goto('http://localhost:48629/#/profile');
                    await page.reload();
                    await ready();
                }
                await page.evaluate(async ({ pass, key }) => {
                    const ai = window.ai;
                    ai.cfg.profiles = [{ id: 'before', name: '原供应商', provider: 'openai', baseUrl: 'https://never-called.invalid', model: 'old' }];
                    ai.cfg.activeProfileId = 'before';
                    ai.keyMap = { before: 'test-existing-key' };
                    ai.loadActiveProfileToForm();
                    await ai.persist();
                    await ai.persistKeyMap();
                    // Fixture only: a successfully decrypted but malformed package must not replace anything.
                    window.__qaBadCipher = await ai.encryptData(JSON.stringify({ profiles: [{}] }), pass);
                    window.__qaValidCipher = await ai.encryptData(JSON.stringify({
                        activeProfileId: 'restored',
                        profiles: [{ id: 'restored', name: '恢复的供应商', provider: 'openai', baseUrl: 'https://never-called.invalid', model: 'restored-model', apiKey: key }],
                        models: [{ id: 'restored-model', profileId: 'restored', displayName: '恢复的离线模型' }],
                        search: { config: { searchProviders: [], networkDefaults: {} }, keyMap: {} },
                        voice: {priority:'online-first',cache:true,timeoutMs:4000,engines:[{
                            id:'restored-voice',name:'恢复音源',url:'https://never-called.invalid/tts',header:{Authorization:'synthetic-voice-header'}
                        }]}
                    }), pass);
                    window.data.db.aiCipher = { payload: window.__qaValidCipher };
                    window.__qaScheduled = [];
                    if (window.sync) window.sync.scheduleAutoPush = () => window.__qaScheduled.push(new Error().stack);
                    window.__qaImportCalls = 0;
                    const original = ai.importFromSync;
                    ai.importFromSync = function (...args) { window.__qaImportCalls++; return original.apply(this, args); };
                }, { pass, key });
                const room = await backup(), input = room.locator('#aiDecryptPass'), button = room.locator('#pfEncAiDecryptBtn');
                const result = room.locator('#pfEncAiResult');
                const cancel = room.locator('#pfEncAiCancelBtn');
                const confirm = room.locator('#pfEncAiConfirmBtn');
                const before = () => page.evaluate(() => ({
                    ids: window.ai.cfg.profiles.map(p => p.id),
                    preserved: window.ai.apiKeyFor('before') === 'test-existing-key'
                }));
                await button.tap();
                await result.getByText('请输入解密密码。').waitFor();
                await input.fill(pass);
                await button.tap();
                await cancel.tap();
                await result.getByText(/已取消/).waitFor();
                assert.deepEqual(await before(), { ids: ['before'], preserved: true });
                await input.fill('wrong-test-password');
                await button.tap();
                await result.getByText(/解密失败/).waitFor();
                assert.deepEqual(await before(), { ids: ['before'], preserved: true });
                await page.evaluate(()=>window.data.db.aiCipher.payload=window.__qaBadCipher);
                await input.fill(pass);
                await button.tap();
                await result.getByText(/加密包无效/).waitFor();
                assert.deepEqual(await before(), { ids: ['before'], preserved: true });
                await page.evaluate(() => {
                    window.data.db.aiCipher.payload = window.__qaValidCipher;
                    window.data._dbWriteBlocked = true;
                });
                await input.fill(pass);
                await button.tap();
                await result.getByText(/关闭其他标签页/).waitFor();
                assert.deepEqual(await before(), { ids: ['before'], preserved: true });
                await page.evaluate(() => {
                    window.data._dbWriteBlocked = false;
                    const decrypt = window.ai.decryptData;
                    window.ai.decryptData = async function (...args) {
                        await new Promise(resolve => { window.__qaReleaseDecrypt = resolve; });
                        return decrypt.apply(this, args);
                    };
                });
                const scheduledBeforeSuccess = await page.evaluate(() => window.__qaScheduled);
                await input.fill(pass);
                await button.tap();
                await page.waitForFunction(() => typeof window.__qaReleaseDecrypt === 'function');
                assert.equal(await button.isDisabled(), true);
                await button.dispatchEvent('click');
                await page.evaluate(() => window.__qaReleaseDecrypt());
                await room.getByText(/合并 1 个音源/).waitFor();
                await confirm.tap();
                await result.getByText(/敏感配置已恢复到本机：1 个供应商/).waitFor();
                assert.equal(await page.evaluate(()=>window.data.db.voice.engines.some(e=>e.id==='restored-voice'&&e.header.Authorization==='synthetic-voice-header')),true);
                assert.equal(await page.evaluate(()=>document.body.innerText.includes('synthetic-voice-header')),false);
                assert.equal(await input.inputValue(), '');
                assert.deepEqual(await page.evaluate(() => window.__qaScheduled), scheduledBeforeSuccess, 'restoring locally must not queue a remote push');
                assert.equal(await page.evaluate(() => window.__qaImportCalls), 1, 'no second import on a repeated click');
                const checkRooms = async () => {
                    await page.locator('#pfProvRow_restored').getByText('恢复的供应商').waitFor();
                    assert.equal(await page.locator('#pfProvRow_before').count(), 0);
                    await page.locator('#pfAiTab_models').tap();
                    await page.getByText('恢复的离线模型', { exact: true }).waitFor();
                    assert.equal(await page.evaluate(key => document.body.innerText.includes(key), key), false);
                    assert.equal(await page.evaluate(key => window.ai.apiKeyFor('restored') === key, key), true);
                    assert.equal(await page.evaluate(() => window.ai.cfg.activeProfileId), 'restored');
                };
                await room.locator('#pfEncAiViewBtn').tap();
                await checkRooms();
                await page.goto('http://localhost:48629/#/profile');
                await page.reload();
                await ready();
                const reloaded = await backup();
                await reloaded.locator('#pfEncAiViewBtn').tap();
                await checkRooms();
                assert.deepEqual(outbound, []);
                assert.deepEqual(errors, []);
            } finally { await ctx.close(); }
        }
        const { ctx, page, backup, errors, outbound } = await openConfig(browser, 'http://rehab-config.test', 390, 844);
        try {
            assert.equal(await page.evaluate(() => isSecureContext || Boolean(crypto.subtle)), false);
            await page.evaluate(() => { window.data.db.aiCipher = { payload: { synthetic: true } }; });
            const room = await backup();
            await room.getByText(/当前地址不支持安全解密/).waitFor();
            assert.equal(await room.locator('#aiDecryptPass').isDisabled(), true);
            assert.equal(await room.locator('#pfEncAiDecryptBtn').isDisabled(), true);
            assert.deepEqual(outbound, []);
            assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
    } finally { await browser.close(); }
});
