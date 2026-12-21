// @ts-nocheck
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';
import { prepareWebRelease } from '../scripts/prepare-web-release.mjs';
import { startCoachPreview } from '../scripts/serve-coach-preview.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
for (const width of [390, 1100]) {
    test('Tide conversations isolate requests and locate cold-history hits at ' + width + 'px', { timeout: 65000 }, async () => {
        const parent = path.join(root, '.tmp');
        await mkdir(parent, { recursive: true });
        const stage = await mkdtemp(path.join(parent, 'coach-conversations-'));
        let browser, context, preview;
        try {
            const pack = path.join(stage, 'app');
            await prepareWebRelease(root, pack);
            preview = await startCoachPreview(pack);
            ({ browser } = await launchAuditBrowser(chromium));
            context = await browser.newContext({ viewport: { width, height: 844 }, serviceWorkers: 'block' });
            const external = [];
            await context.route(url => url.origin !== preview.origin, async route => {
                external.push(route.request().url()); await route.abort();
            });
            await context.addInitScript(origin => {
                if (location.origin !== origin || localStorage.getItem('coach-convo-fixture')) return;
                localStorage.setItem('coach-convo-fixture', '1');
                localStorage.setItem('storageVersion', '4');
                const at0 = Date.now() - 86400000;
                const rows = Array.from({ length: 112 }, (_, i) => ({
                    id: 'legacy-' + i, role: i % 2 ? 'assistant' : 'user',
                    content: i === 0 ? 'older needle sapphire' : 'legacy note ' + i,
                    at: new Date(at0 + i * 1000).toISOString(), updatedAt: at0 + i * 1000,
                }));
                Object.assign(rows[1], { replyToId:'legacy-0', versionIdx:0, versionActive:true });
                rows.push({ ...rows[1], id:'legacy-hidden', content:'older alternate answer', versionIdx:1, versionActive:false });
                localStorage.setItem('rehab_pro_universal_db', JSON.stringify({
                    schemaVersion: 1, lastModified: at0, actions: [], routines: [], history: [], health: { aiAdviceChat: rows }
                }));
            }, preview.origin);
            const page = await context.newPage(); page.setDefaultTimeout(12000);
            const problems = [];
            page.on('pageerror', err => problems.push(err.message));
            await page.goto(preview.url('ai-coach'));
            await page.waitForFunction(() => window.data?._readyState === 'ready' && window.data?._coachSessions);
            const list = page.locator('.tc-session-timeline');
            const chat = page.getByRole('button', { name: '历史会话', exact: true });
            const sidebar = page.locator('#tc-history');
            const open = async () => {
                if (width < 1024 && !(await sidebar.isVisible())) await chat.click();
                await sidebar.waitFor();
            };
            await list.getByText('legacy note 111', { exact: true }).waitFor();
            assert.equal(await list.locator('[data-message-id]').count(), 30);
            const older = page.getByRole('button', { name: '加载更早消息', exact: true });
            await older.click();
            await list.getByText('legacy note 52', { exact: true }).waitFor();
            assert.equal(await list.locator('[data-message-id]').count(), 60);

            const prompt = page.locator('#advicePrompt');
            await prompt.fill('legacy unsent draft');
            await open();
            await sidebar.getByRole('button', { name: '＋ 新建对话' }).click();
            await list.getByText('Rehab 个人健康教练').waitFor();
            assert.equal(await prompt.inputValue(), '');
            const newSession = await page.evaluate(() => data._coachSessions.currentSessionId());
            assert.notEqual(newSession, 'legacy');
            // Seed only a fake provider and intercept the model call in-process.
            await page.evaluate(async () => {
                await data.ensureAiRuntime();
                const provider = 'openai-responses', profileId = 'fixture';
                ai.cfg.enabled = true;
                ai.cfg.profiles = [{id:profileId,name:'Fixture',provider,baseUrl:'https://mock.invalid/v1',model:'gemma-fixture'}];
                ai.cfg.activeProfileId = profileId;
                ai.keyMap = { [profileId]: 'fake-test-only' };
                ai.models = [{id:'gemma-fixture',profileId,provider,capabilities:{text:true}}];
                ai.cfg.taskRoutes = {'advice.chat':{primary:{profileId,modelId:'gemma-fixture'},fallbackMode:'manual'}};
                window.testCalls = [];
                ai.runStream = async (_task, messages, _max, onToken, options = {}) => {
                    window.testCalls.push(messages.map(m => [m.role, m.content]));
                    const latest = String(messages.at(-1)?.content || '');
                    if (latest.includes('failure fixture')) throw new Error('fixture failure only');
                    const reply = 'isolated test answer';
                    await new Promise(resolve => setTimeout(resolve, 140));
                    onToken?.('isolated ', 'isolated ');
                    if (latest.includes('stop fixture')) {
                        await new Promise((resolve, reject) => {
                            if (options.signal?.aborted) reject(options.signal.reason);
                            else options.signal?.addEventListener('abort', () => reject(options.signal.reason), {once:true});
                        });
                    }
                    await new Promise(resolve => setTimeout(resolve, 90));
                    onToken?.('test answer', reply, {done:true});
                    return {text:reply,meta:{}};
                };
            });
            await prompt.fill('fresh session question');
            await page.getByRole('button', { name: '发送问题', exact: true }).click();
            await list.getByText('isolated test answer', { exact: true }).waitFor();
            await page.waitForFunction(() => !data._adviceSending);
            const audit = await page.evaluate(() => ({
                calls: window.testCalls,
                rows: data.db.health.aiAdviceChat.filter(row => ['fresh session question','isolated test answer'].includes(row.content))
                    .map(row => row.coachSessionId)
            }));
            assert.ok(audit.calls.length);
            assert.ok(!JSON.stringify(audit.calls).includes('legacy note'));
            assert.deepEqual(audit.rows, [newSession, newSession]);
            assert.equal(await list.getByText('legacy note 111', { exact: true }).count(), 0);
            await prompt.fill('failure fixture');
            await page.getByRole('button', { name: '发送问题', exact: true }).click();
            await page.waitForFunction(() => !data._adviceSending && data.db.health.aiAdviceChat.some(r => r.error && r.retryPrompt === 'failure fixture'));
            await prompt.fill('stop fixture');
            await page.getByRole('button', { name: '发送问题', exact: true }).click();
            await page.waitForFunction(() => data._adviceSending && data.db.health.aiAdviceChat.some(r => r.id === data._activeAdvicePendingId && String(r.content).includes('isolated')));
            await page.getByRole('button', { name: '停止生成', exact: true }).click();
            await page.waitForFunction(() => !data._adviceSending);
            const exceptional = await page.evaluate(() => data.db.health.aiAdviceChat.filter(r => r.stopped || (r.error && r.retryPrompt === 'failure fixture')).map(r => r.coachSessionId));
            assert.deepEqual(exceptional, [newSession,newSession]);
            await open();
            const query = sidebar.getByRole('searchbox', { name: '搜索聊天记录' });
            await query.fill('needle sapphire');
            await sidebar.getByRole('button').filter({ hasText: 'older needle sapphire' }).click();
            await list.getByText('older needle sapphire', { exact: true }).waitFor();
            assert.equal(await page.evaluate(() => data._coachSessions.currentSessionId()), 'legacy');
            assert.equal(await prompt.inputValue(), 'legacy unsent draft');
            assert.equal(await list.getByText('isolated test answer', { exact: true }).count(), 0);
            assert.ok(await list.locator('[data-message-id]').count() <= 30);
            await list.getByRole('button', { name: '下一个版本' }).first().click();
            try { await list.getByText('older alternate answer', { exact: true }).waitFor(); }
            catch (error) {
                console.log('variant diagnostic', JSON.stringify(await page.evaluate(async () => ({
                    mode: data._storageMode,
                    rows: data.db.health.aiAdviceChat.filter(x => x.id === 'legacy-1' || x.id === 'legacy-hidden').map(x => [x.id, x.versionActive, x.replyToId]),
                    group: (await data._coachSessions.repo.getVersionRecords('legacy','legacy-1')).map(x => [x.id,x.versionActive]),
                    mounted: [...document.querySelectorAll('.tc-session-timeline [data-message-id]')].slice(0,8).map(x=>x.dataset.messageId)
                }))));
                throw error;
            }
            assert.equal(await list.getByText('legacy note 1',{exact:true}).count(), 0);
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
            assert.deepEqual(problems, []);
            assert.deepEqual(external.filter(url => /mock\.invalid/.test(url)), []);
            console.log('QA ' + preview.id + ' ' + width + 'px storage=' + await page.evaluate(() => data._storageMode));
            await page.reload();
            await page.waitForFunction(() => window.data?._readyState === 'ready' && window.data?._coachSessions);
            assert.equal(await page.evaluate(() => data._coachSessions.currentSessionId()), 'legacy');
            await page.waitForFunction(() => document.getElementById('advicePrompt')?.value === 'legacy unsent draft');
        } finally {
            await context?.close();
            await browser?.close();
            await preview?.close();
            assert.equal(path.dirname(stage), parent);
            await rm(stage, { recursive: true, force: true });
        }
    });
}
