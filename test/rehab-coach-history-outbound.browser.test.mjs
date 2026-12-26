// @ts-nocheck
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const origin = 'http://127.0.0.1:38651';
const provider = 'https://coach-history-mock.invalid';
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
for (const width of [390, 1100]) test(`real Coach outgoing context preserves early history and authorization at ${width}px`, { timeout: 90000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    const context = await browser.newContext({ viewport: { width, height: 844 }, serviceWorkers: 'block' });
    const outgoing = [], errors = [], unexpected = [];
    try {
        await context.route('**/*', async route => {
            const req = route.request(), url = new URL(req.url());
            if (url.origin === provider && url.pathname === '/v1/chat/completions') {
                const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
                if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
                const body = req.postDataJSON(); outgoing.push(body);
                const content = `合成回复-${outgoing.length}`;
                if (body.stream) return route.fulfill({ headers, contentType: 'text/event-stream', body: `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n` });
                return route.fulfill({ headers, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }) });
            }
            if (url.origin !== origin) {
                if (['xhr', 'fetch'].includes(req.resourceType())) unexpected.push(url.origin);
                return route.abort();
            }
            const file = path.resolve(root, '.' + url.pathname);
            if (path.relative(root, file).startsWith('..')) return route.abort();
            try { return route.fulfill({ body: await readFile(file), contentType: mime[path.extname(file)] || 'application/octet-stream' }); }
            catch { return route.fulfill({ status: 404 }); }
        });
        const page = await context.newPage(); page.on('pageerror', e => errors.push(e.message)); page.setDefaultTimeout(18000);
        await page.addInitScript(() => localStorage.setItem('storageVersion', '4'));
        await page.goto(origin + '/index.html#/ai-coach');
        await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'ai-coach' && window.data?._readyState === 'ready');
        await page.evaluate(async ({ provider }) => {
            await window.data.ensureAiRuntime(); const { ai, data } = window;
            ai.cfg.enabled = true; ai.cfg.profiles = [{ id: 'mock-history', name: '合成测试路由', provider: 'openai', baseUrl: provider + '/v1', model: 'gpt-4o' }];
            ai.cfg.activeProfileId = 'mock-history'; ai.keyMap = { 'mock-history': 'synthetic-key' };
            ai.models = [{ id: 'gpt-4o', profileId: 'mock-history', displayName: '测试模型', capabilities: { vision: true } }];
            ai.cfg.taskRoutes = { 'advice.chat': { primary: { profileId: 'mock-history', modelId: 'gpt-4o' }, fallbackMode: 'manual', network: { mode: 'off' } } };
            const key = days => { const d = new Date(data.logicalDateKey() + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - days); return d.toISOString().slice(0,10); };
            const old = key(180), now = key(0);
            window.__historyFixture = { old, now };
            data.db.health.weights = Array.from({ length: 60 }, (_, i) => ({ id: 'w-' + i, date: key(180 - i*3), weight: i === 0 ? 123.45 : 100 - i/10 }));
            data.db.health.foodLogs = Array.from({ length: 60 }, (_, i) => ({ id: 'food-' + i, date: key(180-i*3), name: 'SYNTH_FOOD', cal: 500, pro: 10 }));
            data.db.history = [{ id: 'hist-old', date: old, dayKey: old, duration: 600, actions: [{ name: 'SYNTH_EARLY_PAIN', painScore: 7, stopReason: 'SYNTH_STOP' }] }];
            data.db.health.rehabWeekly = [{ id: 'rx-old', weekStart: old, actions: [{ name: 'SYNTH_OLD_RX', status: 'stopped', coachNote: 'SYNTH_OLD_REHAB_RULE' }] }];
            data.adviceContexts = { diet: true, training: true, weight: true, goal: true }; data.adviceContextMode = 'light'; data.adviceRange = 'today';
            data.save?.({ render: false });
            await data.flush?.();
            data.rerenderAdvicePanel();
        }, { provider });
        await page.waitForFunction(() => window.data?._coachSessions?.currentSessionId?.());
        const { old } = await page.evaluate(() => window.__historyFixture);
        const send = async (prompt, count) => {
            await page.locator('#advicePrompt').fill(prompt); await page.waitForFunction(() => !document.querySelector('#adviceSendBtn')?.disabled); await page.locator('#adviceSendBtn').click();
            try { await page.waitForFunction(i => !window.data._adviceSending && window.data.db.health.aiAdviceChat.some(r => r.role === 'assistant' && r.content.includes('合成回复-' + i)), count); } catch (e) { console.error('synthetic request diagnostics', { count, outgoing: outgoing.length, errors, unexpected, state: await page.evaluate(() => ({sending: window.data._adviceSending, rows: window.data.db.health.aiAdviceChat.map(r=>({role:r.role,content:r.content,pending:r.pending,error:r.error})), prompt: document.querySelector('#advicePrompt')?.value})) }); throw e; }
            return JSON.stringify(outgoing[count-1]?.messages);
        };
        const all = await send('请综合分析全部历史记录的体重、康复、训练和饮食情况',1);
        assert.match(all,/123\.45kg/); assert.match(all,/SYNTH_OLD_REHAB_RULE/); assert.match(all,/SYNTH_EARLY_PAIN|SYNTH_STOP/); assert.match(all,/30000kcal/);
        const evidence = await page.evaluate(() => window.data.db.health.aiAdviceChat.find(r=>r.role==='assistant' && r.content.includes('合成回复-1')).contextEvidence);
        assert.equal(evidence.coverage.weights.total,60); assert.equal(evidence.coverage.foods.total,60); assert.equal(evidence.coverage.weights.from,old);
        await page.evaluate(() => { window.data.adviceContexts = { diet:false, training:false, weight:true, goal:false }; });
        const one = await send(`分析${old}当天体重`,2);
        assert.match(one,/123\.45/); assert.doesNotMatch(one,/SYNTH_FOOD|SYNTH_OLD_REHAB_RULE|SYNTH_EARLY_PAIN|30000kcal/);
        await page.evaluate(() => { window.data.adviceContextMode='none'; });
        const isolated = await send('仅提问：我的全部健康数据',3);
        assert.doesNotMatch(isolated,/123\.45|SYNTH_|30000kcal/);
        assert.equal(outgoing.length,3); assert.deepEqual(errors,[]); assert.deepEqual(unexpected,[]);
    } finally { await context.close(); await browser.close(); }
});
