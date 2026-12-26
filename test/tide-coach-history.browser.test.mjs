// @ts-nocheck
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const base = 'http://127.0.0.1:38676';
const dir = '.tmp/tide-coach-history';
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
    '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
async function geometry(surface) {
    return surface.evaluate(el => {
        const style = getComputedStyle(el);
        const box = el.querySelector('.coSearchBox');
        const bounds = el.getBoundingClientRect();
        return { padding: style.padding, radius: style.borderRadius,
            fieldHeight: box.clientHeight + box.clientTop * 2, fieldRadius: getComputedStyle(box).borderRadius,
            width: bounds.width, left:bounds.left, right:bounds.right, viewport:innerWidth };
    });
}
for (const [width, height] of [[390, 844], [820, 1180]]) {
    test(`independent local message search and real cold-store jump at ${width}×${height}`, { timeout: 40000 }, async () => {
        await mkdir(dir, { recursive: true });
        const { browser } = await launchAuditBrowser(chromium);
        try {
            const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true,
                reducedMotion: 'reduce', serviceWorkers: 'block' });
            const failures = [];
            await context.route('**/*', async r => {
                const url = new URL(r.request().url());
                if (url.origin !== base || url.pathname.split('/').some(part => part.startsWith('.'))) {
                    if (['fetch', 'xhr'].includes(r.request().resourceType())) failures.push(url.origin);
                    return r.abort();
                }
                const f = url.pathname.slice(1) || 'index.html';
                try { return r.fulfill({ body: await readFile(f), contentType: mime[path.extname(f)] || 'application/octet-stream' }); }
                catch { return r.fulfill({ status: 404 }); }
            });
            await context.addInitScript(() => {
                localStorage.setItem('storageVersion', '4');
                localStorage.setItem('rehab_pro_theme_cfg', JSON.stringify({ mode: 'tide', colorMode: 'light' }));
            });
            const p = await context.newPage();
            p.setDefaultTimeout(9000);
            p.on('pageerror', e => failures.push(e.message));
            await p.goto(base + '/#/ai/advice');
            await p.locator('#ai-coach .tc-bar').waitFor();
            assert.equal(await p.title(), '训练助手');
            await p.evaluate(async () => {
                await window.loadAppScript('storage/idb-advice-collections');
                const old = new Date(Date.now() - 60 * 86400000);
                const recent = { id: 'tide-history-recent', role: 'user', content: '合成历史 近期锚点 <mark>原文</mark>',
                    at: new Date().toISOString(), updatedAt: Date.now() };
                await window.adviceCollections.putMany([{ id: 'tide-history-cold', role: 'assistant', model: '离线测试模型',
                    content: '合成历史 冷库锚点', at: old.toISOString(), updatedAt: +old }]);
                window.data.db.health.aiAdviceChat = [recent];
                const api = window.dataStore?.advice || window.data.advice;
                if (!api.store) throw Error('Cold fixture requires real IndexedDB');
                api.searchClient = null;
                let scans = 0;
                const store = api.store;
                store.searchSessionRows = ((run) => (...args) => { scans++; return run(...args); })(store.searchSessionRows.bind(store));
                window.__tideColdScans = () => scans;
                window.ai.runStream = async () => { throw Error('历史浏览不能启动推理'); };
                window.data._coachSessions.repo.invalidate();
                await window.data._coachSessions.updateSessions();
            });
            const history = p.locator('#tc-history.coHistory');
            const sessionTrigger = p.getByRole('button', {name:'会话管理',exact:true});
            const searchTrigger = p.getByRole('button', {name:'搜历史',exact:true});
            assert.equal(await history.isHidden(), true);
            await sessionTrigger.tap();
            await history.waitFor();
            assert.equal(await history.getByRole('searchbox').count(), 0, 'management contains session list only');
            await history.getByRole('button', {name:'＋ 新建对话'}).waitFor();
            await p.getByRole('dialog',{name:'历史会话'}).getByRole('button',{name:'关闭'}).tap();
            await history.waitFor({state:'hidden'});
            await searchTrigger.tap();
            const dialog = p.getByRole('dialog',{name:'搜索聊天记录'});
            await dialog.waitFor();
            const search = dialog.locator('.tc-search-content');
            assert.equal(await dialog.locator('.tc-session-entry,.advice-search-panel,.advice-range-tabs').count(),0);
            assert.equal(await history.isHidden(), true, 'search does not open management');
            const input = dialog.getByRole('searchbox');
            assert.equal(await input.evaluate(n=>document.activeElement===n),true);
            // The new layout deliberately separates the old reference container,
            // but retains the frozen visual styling of its search field.
            const original = await context.newPage();
            await original.goto(base + '/docs/rehab-today-tide/coach.html');
            await original.locator('#coTopSearchBtn').tap();
            const source = original.locator('#coMobileSearchPanel');
            await source.waitFor();
            const actualGeometry = await geometry(search), refGeometry = await geometry(source);
            assert.equal(actualGeometry.fieldHeight, refGeometry.fieldHeight);
            assert.equal(actualGeometry.fieldRadius, refGeometry.fieldRadius);
            assert.ok(actualGeometry.left>=0 && actualGeometry.right<=actualGeometry.viewport, JSON.stringify(actualGeometry));
            await original.screenshot({path:dir+'/reference-'+width+'.png'});
            await original.close();
            await p.screenshot({path:dir+'/production-'+width+'.png'});
            // No cold query for incomplete input; one bounded global scan for
            // both working-set and actual IndexedDB historical rows.
            await input.fill('合');
            await dialog.getByText('输入至少两个字后搜索').waitFor();
            assert.equal(await p.evaluate(()=>window.__tideColdScans()),0);
            await input.fill('合成历史');
            await dialog.getByText('找到 2 条消息').waitFor();
            assert.equal(await p.evaluate(()=>window.__tideColdScans()),1);
            assert.equal(await dialog.locator('.coHistoryMark').first().innerText(),'合成历史');
            assert.equal(await dialog.getByRole('button',{name:/近期锚点/}).locator('small').innerText(),'合成历史 近期锚点 <mark>原文</mark>');
            await dialog.getByRole('button',{name:/冷库锚点/}).tap();
            const target=p.locator('[data-advice-id="tide-history-cold"]');
            await target.waitFor();
            await dialog.waitFor({state:'hidden'});
            assert.equal(await target.evaluate(n=>n===document.activeElement),true);
            await p.screenshot({path:dir+'/cold-result-'+width+'.png'});
            await searchTrigger.tap();
            await input.fill('合成历史');
            await dialog.getByRole('button',{name:'清空搜索',exact:true}).tap();
            assert.equal(await input.inputValue(),'');
            await input.press('Escape');
            await dialog.waitFor({state:'hidden'});
            assert.equal(await searchTrigger.evaluate(n=>n===document.activeElement),true);
            assert.deepEqual(failures, []);
        } finally { await browser.close(); }
    });
}
