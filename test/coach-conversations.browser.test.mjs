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
            const chat = page.getByRole('button', { name: '会话管理', exact: true });
            const sidebar = page.locator('#tc-history');
            const open = async () => {
                if (width < 1024 && !(await sidebar.isVisible())) await chat.click();
                await sidebar.waitFor();
                assert.equal(await sidebar.getByRole('searchbox').count(), 0, 'session manager must not contain search');
            };
            page.on('console', m => { if(m.text().includes('[coach-conversations]')) console.log('Coach read warning',m.text()); });
            try { await list.getByText('legacy note 111', { exact: true }).waitFor(); }
            catch (error) {
                console.log('INITIAL COACH DIAGNOSTIC', JSON.stringify(await page.evaluate(async () => {
                    const d=window.data, db=await window.storageIdb.open(), tx=db.transaction('kv','readonly'), kv=tx.objectStore('kv');
                    const get=key=>new Promise((resolve,reject)=>{const r=kv.get(key);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
                    const [stamp,restore,recovery,marker]=await Promise.all([get(d.DB_KEY+':working-revision-v1'),get('__rehabLocalRestoreNext'),get(d.DB_KEY+':backup-recovery-v1'),get('__rehabLocalRestoreReady')]);
                    return {mode:d._storageMode,bootDirty:d._bootDirty,dirty:d._dbDirty,persisting:d._persisting,session:d._coachSessions?.currentSessionId(),ids:[...document.querySelectorAll('.tc-session-timeline [data-message-id]')].map(x=>x.dataset.messageId),failure:document.querySelector('.tc-session-failure')?.textContent,old: await window.adviceCollections.getByIds(['legacy-111']),stamp,restore:!!restore,recovery:!!recovery,marker:!!marker,localRevision:window.adviceCollections.sessionIndexRevision,db:db.name};
                })));
                throw error;
            }
            const initialSearch = page.getByRole('button',{name:'搜历史',exact:true});
            const toolbar = page.locator('.tc-bar');
            assert.equal(await toolbar.getByRole('button',{name:'会话管理',exact:true}).count(),1);
            await initialSearch.click();
            const searchPanel=page.getByRole('dialog',{name:'搜索聊天记录'});
            await searchPanel.waitFor();
            assert.equal(await searchPanel.getByRole('button',{name:'＋ 新建对话'}).count(),0);
            await searchPanel.getByRole('searchbox').press('Escape');
            await searchPanel.waitFor({state:'hidden'});
            assert.equal(await initialSearch.evaluate(el=>el===document.activeElement),true);
            assert.equal(await list.locator('[data-message-id]').count(), 30);
            const dock = page.locator('.tc-jump-dock');
            const scrollY = () => page.evaluate(() => window.data._adviceCurrentScrollY(window.data._adviceScrollContainer()));
            await dock.waitFor();
            // Start the step test inside the current window, independent of the
            // first-paint scroll policy or the fixed composer/dock clearance.
            await page.evaluate(() => {
                const viewport = window.data._adviceScrollContainer();
                window.data._adviceSetScrollY(viewport, window.data._adviceMaxScrollY(viewport) * 0.6, false);
            });
            await page.waitForFunction(() => window.data._adviceCurrentScrollY(window.data._adviceScrollContainer()) > 100);
            const inside = await scrollY();
            await dock.getByRole('button', { name: '上一段对话' }).click();
            await page.waitForFunction(previous => window.data._adviceCurrentScrollY(window.data._adviceScrollContainer()) < previous - 8, inside);
            await dock.getByRole('button', { name: '回到顶部' }).click();
            await list.getByText('older needle sapphire', { exact: true }).waitFor();
            const oldest = await scrollY();
            await dock.getByRole('button', { name: '下一段对话' }).click();
            await page.waitForFunction(previous => window.data._adviceCurrentScrollY(window.data._adviceScrollContainer()) > previous + 8, oldest);
            await dock.getByRole('button', { name: '回到最新' }).click();
            await list.getByText('legacy note 111', { exact: true }).waitFor();
            await page.waitForFunction(() => {
                const content = document.querySelector('[data-message-id="legacy-111"] .advice-bubble-content');
                const viewport = window.data._adviceScrollContainer();
                if (!content || !viewport) return false;
                const rect = content.getBoundingClientRect();
                const bar = document.querySelector('.tc-bar')?.getBoundingClientRect();
                const composer = document.querySelector('.advice-composer-stack')?.getBoundingClientRect();
                const top = Math.max(viewport === document.scrollingElement ? 0 : viewport.getBoundingClientRect().top, bar?.bottom ?? 0);
                const bottom = Math.min(innerHeight, composer?.top ?? innerHeight);
                return rect.bottom > top && rect.top < bottom;
            });
            const older = page.getByRole('button', { name: '加载更早消息', exact: true });
            await older.click();
            await list.getByText('legacy note 52', { exact: true }).waitFor();
            assert.equal(await list.locator('[data-message-id]').count(), 60);
            const gaps = await list.evaluate(root => {
                const chunks = [...root.querySelectorAll('[data-coach-paged-chunk]')];
                const bubble = row => row.querySelector('.advice-bubble');
                const gap = (first, second) => bubble(second).getBoundingClientRect().top - bubble(first).getBoundingClientRect().bottom;
                return { inChunk: gap(chunks[0].children[0], chunks[0].children[1]),
                    across: gap(chunks[0].lastElementChild, chunks[1].firstElementChild) };
            });
            assert.ok(gaps.inChunk >= 11 && gaps.across >= 11, JSON.stringify(gaps));

            const prompt = page.locator('#advicePrompt');
            await prompt.fill('legacy unsent draft');
            await open();
            await sidebar.getByRole('button', { name: '＋ 新建对话' }).click();
            await list.getByText('Rehab 个人健康教练').waitFor();
            assert.equal(await prompt.inputValue(), '');
            const newSession = await page.evaluate(() => window.data._coachSessions.currentSessionId());
            assert.notEqual(newSession, 'legacy');
            // Seed only a fake provider and intercept the model call in-process.
            await page.evaluate(async () => {
                await window.data.ensureAiRuntime();
                const provider = 'openai-responses', profileId = 'fixture';
                window.ai.cfg.enabled = true;
                window.ai.cfg.profiles = [{id:profileId,name:'Fixture',provider,baseUrl:'https://mock.invalid/v1',model:'gemma-fixture'}];
                window.ai.cfg.activeProfileId = profileId;
                window.ai.keyMap = { [profileId]: 'fake-test-only' };
                window.ai.models = [{id:'gemma-fixture',profileId,provider,capabilities:{text:true}}];
                window.ai.cfg.taskRoutes = {'advice.chat':{primary:{profileId,modelId:'gemma-fixture'},fallbackMode:'manual'}};
                window.testCalls = [];
                window.titleCalls = [];
                const originalRun=window.ai.run.bind(window.ai), originalPrepare=window.ai._prepareReasoningRequestOptions.bind(window.ai);
                window.ai._prepareReasoningRequestOptions = (eff,...args) => eff.taskId === 'advice.title'
                    ? Promise.resolve({effectiveDepth:eff.reasoningDepth}) : originalPrepare(eff,...args);
                window.ai.run = opts => {
                    if (opts.taskId !== 'advice.title') return originalRun(opts);
                    window.titleCalls.push(opts);
                    return Promise.resolve(opts.messages.at(-1).content === 'second session question' ? '第二会话标题' : '首个会话标题');
                };
                window.ai.runStream = async (_task, messages, _max, onToken, options = {}) => {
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
            await page.waitForFunction(() => !window.data._adviceSending);
            await page.waitForFunction(() => window.data.db.health.aiAdviceChat.some(row=>row.coachSessionTitle === '首个会话标题'));
            const titleProof=await page.evaluate(async()=>({
                request:window.titleCalls[0], stored:(await window.adviceCollections.getByIds(
                    [window.data.db.health.aiAdviceChat.find(row=>row.coachSessionTitle==='首个会话标题').id]))[0].coachSessionTitle
            }));
            assert.equal(titleProof.stored,'首个会话标题');
            assert.equal(titleProof.request.routeOverride.reasoningDepth,'low');
            assert.equal(titleProof.request.disableNetworkSearch,true);
            assert.deepEqual(titleProof.request.messages[1],{role:'user',content:'fresh session question'});
            const audit = await page.evaluate(() => ({
                calls: window.testCalls,
                rows: window.data.db.health.aiAdviceChat.filter(row => ['fresh session question','isolated test answer'].includes(row.content))
                    .map(row => row.coachSessionId)
            }));
            assert.ok(audit.calls.length);
            assert.ok(!JSON.stringify(audit.calls).includes('legacy note'));
            assert.deepEqual(audit.rows, [newSession, newSession]);
            const turnOrder = await list.locator('.tc-message-row .advice-bubble').evaluateAll(bubbles =>
                bubbles.map(bubble => bubble.classList.contains('user') ? 'user' : 'assistant'));
            assert.deepEqual(turnOrder, ['user', 'assistant'], 'prompt is above its same-timestamp answer');
            assert.equal(await list.locator('.advice-version-switcher').count(), 0, 'ordinary answer has one version');
            assert.equal(await list.getByText('legacy note 111', { exact: true }).count(), 0);
            await prompt.fill('failure fixture');
            await page.getByRole('button', { name: '发送问题', exact: true }).click();
            await page.waitForFunction(() => !window.data._adviceSending && window.data.db.health.aiAdviceChat.some(r => r.error && r.retryPrompt === 'failure fixture'));
            await prompt.fill('stop fixture');
            await page.getByRole('button', { name: '发送问题', exact: true }).click();
            await page.waitForFunction(() => window.data._adviceSending && window.data.db.health.aiAdviceChat.some(r => r.id === window.data._activeAdvicePendingId && String(r.content).includes('isolated')));
            await page.getByRole('button', { name: '停止生成', exact: true }).click();
            await page.waitForFunction(() => !window.data._adviceSending);
            const exceptional = await page.evaluate(() => window.data.db.health.aiAdviceChat.filter(r => r.stopped || (r.error && r.retryPrompt === 'failure fixture')).map(r => r.coachSessionId));
            assert.deepEqual(exceptional, [newSession,newSession]);
            await open();
            await sidebar.getByRole('button',{name:'首个会话标题',exact:true}).waitFor();
            await sidebar.getByRole('button',{name:'＋ 新建对话'}).click();
            await list.getByText('Rehab 个人健康教练').waitFor();
            await page.waitForFunction(()=>!document.querySelector('#tc-conversations-drawer[open]'));
            await prompt.fill('second session question');
            await page.getByRole('button',{name:'发送问题',exact:true}).click();
            await page.waitForFunction(()=>window.data.db.health.aiAdviceChat.some(row=>row.coachSessionTitle==='第二会话标题'));
            await open();
            await sidebar.getByRole('button',{name:'首个会话标题',exact:true}).waitFor();
            await sidebar.getByRole('button',{name:'第二会话标题',exact:true}).waitFor();
            await sidebar.getByRole('button',{name:'旧聊天历史',exact:true}).click();
            assert.equal(await page.evaluate(()=>window.titleCalls.length),2);
            const searchTrigger = page.getByRole('button', { name: '搜历史', exact:true });
            await searchTrigger.click();
            const searchDialog = page.getByRole('dialog', { name: '搜索聊天记录' });
            await searchDialog.waitFor();
            assert.equal(await searchDialog.getByRole('button', {name:'＋ 新建对话'}).count(),0);
            assert.equal(await searchDialog.locator('.tc-session-entry').count(),0);
            const query = searchDialog.getByRole('searchbox', { name: '搜索聊天记录' });
            assert.equal(await query.evaluate(el=>el===document.activeElement),true);
            await query.fill('needle sapphire');
            await searchDialog.getByRole('button').filter({ hasText: 'older needle sapphire' }).click();
            await searchDialog.waitFor({state:'hidden'});
            await list.getByText('older needle sapphire', { exact: true }).waitFor();
            assert.equal(await page.evaluate(() => window.data._coachSessions.currentSessionId()), 'legacy');
            assert.equal(await prompt.inputValue(), 'legacy unsent draft');
            assert.equal(await list.getByText('isolated test answer', { exact: true }).count(), 0);
            assert.ok(await list.locator('[data-message-id]').count() <= 30);
            await list.getByRole('button', { name: '下一个版本' }).first().click();
            try { await list.getByText('older alternate answer', { exact: true }).waitFor(); }
            catch (error) {
                console.log('variant diagnostic', JSON.stringify(await page.evaluate(async () => ({
                    mode: window.data._storageMode,
                    rows: window.data.db.health.aiAdviceChat.filter(x => x.id === 'legacy-1' || x.id === 'legacy-hidden').map(x => [x.id, x.versionActive, x.replyToId]),
                    group: (await window.data._coachSessions.repo.getVersionRecords('legacy','legacy-1')).map(x => [x.id,x.versionActive]),
                    mounted: [...document.querySelectorAll('.tc-session-timeline [data-message-id]')].slice(0,8).map(x=>x.dataset.messageId)
                }))));
                throw error;
            }
            assert.equal(await list.getByText('legacy note 1',{exact:true}).count(), 0);
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
            assert.deepEqual(problems, []);
            assert.deepEqual(external.filter(url => /mock\.invalid/.test(url)), []);
            console.log('QA ' + preview.id + ' ' + width + 'px storage=' + await page.evaluate(() => window.data._storageMode));
            await page.reload();
            await page.waitForFunction(() => window.data?._readyState === 'ready' && window.data?._coachSessions);
            assert.equal(await page.evaluate(() => window.data._coachSessions.currentSessionId()), 'legacy');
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
