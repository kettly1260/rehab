import assert from 'node:assert/strict';
import { selectProfileCategory } from './helpers/tide-profile-nav.mjs';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const origin = 'http://127.0.0.1:38587';
const mime = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
    '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml'
};
const dirs = path.join(root, '.tmp', 'tide-voice-visual');

test('Profile voice shows native frozen Tide panels, real preferences and explicit-only TTS', { timeout: 75000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    await mkdir(dirs, { recursive: true });
    try {
        for (const [width, height] of [[390, 844], [820, 1180]]) {
            const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true,
                colorScheme: 'light', reducedMotion: 'reduce', serviceWorkers: 'block' });
            const outside = /** @type {string[]} */ ([]);
            await context.route('**/*', async route => {
                const req = route.request();
                const url = new URL(req.url());
                if (url.origin !== origin || req.method() !== 'GET') {
                    if (!/kaspersky/i.test(url.hostname)) outside.push(url.origin);
                    return route.abort();
                }
                const file = path.resolve(root, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
                if (path.relative(root, file).startsWith('..')) return route.abort();
                try { return route.fulfill({ body: await readFile(file), contentType: mime[path.extname(file)] || 'application/octet-stream' }); }
                catch { return route.fulfill({ status: 404 }); }
            });
            try {
                const page = await context.newPage();
                page.setDefaultTimeout(9000);
                const errors = /** @type {string[]} */ ([]);
                page.on('pageerror', error => errors.push(error.message));
                await page.goto(origin + '/#/profile');
                await selectProfileCategory(page, 'D');
                const trigger = page.locator('[data-profile-entry="voice"]');
                await trigger.waitFor();
                await page.evaluate(() => {
                    const host = /** @type {any} */ (window);
                    host.__calls = 0;
                    host.__voiceSyncIntents=0;
                    const original=host.data.save;
                    host.data.save=function(opts){
                        if(opts?.render===false&&opts?.sync===true)host.__voiceSyncIntents++;
                        return original.call(this,opts);
                    };
                    host.workoutVoice.speak = async () => { host.__calls++; return { engineId: 'fixture', elapsedMs: 8, status: 'ok' }; };
                });
                await trigger.tap();
                const pane = page.locator('[data-tide-voice]');
                await pane.waitFor();
                assert.equal(await pane.locator(':scope > .pfCard').count(), 4);
                assert.equal(await page.locator('#voiceSettingsSheet:not(.hidden)').count(), 0);
                const reference = await context.newPage();
                reference.setDefaultTimeout(9000);
                await reference.goto(origin + '/docs/rehab-today-tide/profile.html?section=voice');
                await reference.locator('#pfVoicePrio_local-only').waitFor();
                const measure = reference.locator('#pfContent .pfCard').first();
                const [app, frozen] = await Promise.all([pane.locator(':scope > .pfCard').first().boundingBox(), measure.boundingBox()]);
                assert.ok(app && frozen && Math.abs(app.x - frozen.x) <= 2 && Math.abs(app.width - frozen.width) <= 2
                    && Math.abs(app.y - frozen.y) <= 6, JSON.stringify({ app, frozen }));
                await reference.screenshot({ path: path.join(dirs, 'frozen-' + width + '.png') });
                await reference.close();
                await page.bringToFront();
                await page.screenshot({ path: path.join(dirs, 'app-' + width + '.png') });

                const choice = pane.locator('#pfVoicePrio_local-only');
                const beforeEdit=await page.evaluate(()=>window['__voiceSyncIntents']);
                await choice.tap();
                assert.equal(await page.evaluate(()=>window['__voiceSyncIntents']),beforeEdit+1);
                await choice.tap();
                assert.equal(await page.evaluate(()=>window['__voiceSyncIntents']),beforeEdit+1,'no-op should not create sync debt');
                assert.equal(await choice.getAttribute('aria-pressed'), 'true');
                const pref = await page.evaluate(() => window['data'].db.voice.priority);
                assert.equal(pref, 'local-only');
                const importCall = pane.locator('#pfLegadoImportBtn');
                await importCall.tap();
                const sheet = page.locator('#pfServiceSheet:modal');
                await sheet.waitFor();
                await sheet.getByLabel('Legado JSON').fill('{"name":"合成音源","url":"https://voice-fixture.invalid/tts"}');
                await sheet.getByRole('button', { name: '预览解析结果' }).tap();
                assert.match(await sheet.getByRole('status').innerText(), /校验通过/);
                assert.equal(await page.evaluate(() => window['data'].db.voice.engines.length), 0);
                assert.equal(await page.evaluate(()=>window['__voiceSyncIntents']),beforeEdit+1,'preview does not schedule sync');
                await page.evaluate(() => history.back());
                await sheet.waitFor({ state: 'detached' });
                await page.waitForFunction(() => !window['navStack']._suppress);
                assert.equal(await importCall.evaluate(button => button === document.activeElement), true);
                assert.equal(await page.evaluate(() => window['__calls']), 0);
                await importCall.tap();
                await sheet.getByLabel('Legado JSON').fill('{"name":"合成音源","url":"https://voice-fixture.invalid/tts"}');
                await sheet.getByRole('button', { name: '预览解析结果' }).tap();
                await sheet.getByRole('button', { name: '确认导入音源' }).tap();
                await sheet.waitFor({ state: 'detached' });
                await pane.getByText('合成音源', { exact: true }).waitFor();
                assert.equal(await page.evaluate(() => window['data'].db.voice.engines[0].name), '合成音源');
                assert.equal(await page.evaluate(()=>window['__voiceSyncIntents']),beforeEdit+2,'confirmed import schedules sync');
                await pane.locator('#pfLegadoRow_0').tap();
                await sheet.getByLabel('音源 URL').fill('https://voice-fixture.invalid/tts?token=AUTHORIZED');
                await sheet.getByRole('button',{name:'保存音源'}).tap();
                await sheet.waitFor({state:'detached'});
                assert.equal(await page.evaluate(()=>window['__voiceSyncIntents']),beforeEdit+3,'confirmed edit schedules sync');
                const sourceIcon = pane.locator('#pfLegadoRow_0 .pfRowIcon');
                assert.equal(await sourceIcon.textContent(), '', 'the glyph cannot leak a ligature name');
                assert.equal(await sourceIcon.locator('svg[aria-hidden="true"] path').isVisible(), true);
                const size = await sourceIcon.locator('svg').boundingBox();
                assert.ok(size && size.width === 18 && size.height === 18);
                await pane.locator('#pfVoiceTestBtn').tap();
                assert.match(await pane.locator('#pfVoiceTestStatus').innerText(), /fixture/);
                assert.equal(await page.evaluate(() => window['__calls']), 1);
                assert.equal(await page.evaluate(()=>window['__voiceSyncIntents']),beforeEdit+3,'audition does not schedule sync');
                await page.evaluate(() => {
                    const host = /** @type {any} */ (window);
                    host.__savedCardio = host.cardio;
                    host.cardio = { ...host.cardio, isRunning: true };
                    host.dispatchEvent(new Event('workout:state'));
                });
                assert.equal(await pane.locator('#pfVoiceTestBtn').isDisabled(), true);
                assert.match(await pane.locator('#pfVoiceTestStatus').innerText(), /不会中断当前计时/);
                assert.equal(await page.evaluate(() => window['__calls']), 1);
                await page.evaluate(() => {
                    const host = /** @type {any} */ (window);
                    host.cardio = host.__savedCardio;
                    delete host.__savedCardio;
                    host.dispatchEvent(new Event('workout:state'));
                });
                await page.reload();
                await trigger.tap();
                await pane.getByText('合成音源', { exact: true }).waitFor();
                assert.equal(await pane.locator('#pfVoicePrio_local-only').getAttribute('aria-pressed'), 'true');
                await page.evaluate(()=>{
                    const host=/** @type {any} */(window),original=host.data.save;
                    host.__voiceSyncIntents=0;
                    host.data.save=function(opts){
                        if(opts?.render===false&&opts?.sync===true)host.__voiceSyncIntents++;
                        return original.call(this,opts);
                    };
                });
                page.once('dialog',dialog=>dialog.accept());
                await pane.getByRole('button',{name:'删除'}).tap();
                assert.equal(await page.evaluate(()=>window['data'].db.voice.engines.length),0);
                assert.equal(await page.evaluate(()=>window['__voiceSyncIntents']),1,'confirmed delete uses existing sync queue');
                assert.deepEqual(errors, []);
                assert.deepEqual(outside, []);
            } finally { await context.close(); }
        }
    } finally { await browser.close(); }
});
