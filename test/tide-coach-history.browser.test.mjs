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
        const chip = el.querySelector('button:not(.coSearchClear)');
        return { padding: style.padding, radius: style.borderRadius,
            fieldHeight: box.clientHeight + box.clientTop * 2, fieldRadius: getComputedStyle(box).borderRadius,
            chipHeight: Math.round(chip.getBoundingClientRect().height) };
    });
}
for (const [width, height] of [[390, 844], [820, 1180]]) {
    test(`frozen local history surface and real cold-store jump at ${width}×${height}`, { timeout: 40000 }, async () => {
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
                api.searchIds = ((run) => (...args) => { scans++; return run(...args); })(api.searchIds.bind(api));
                window.__tideColdScans = () => scans;
                window.ai.runStream = async () => { throw Error('历史浏览不能启动推理'); };
                window.data.setAdviceRange('today');
            });
            const history = p.locator('#tc-history.coHistory');
            assert.equal(await history.isHidden(), true);
            await p.locator('.tc-bar [data-tc-action="search"]').tap();
            await history.getByText(/当前范围日期索引/).waitFor();
            assert.equal(await history.locator('.advice-search-panel, .advice-range-tabs').count(), 0);
            const input = history.getByRole('searchbox');
            assert.equal(await input.evaluate(n => document.activeElement === n), true);
            const active = history.locator('.coHistoryChip[aria-pressed="true"]');
            assert.equal(await active.innerText(), '今日');
            const original = await context.newPage();
            await original.goto(base + '/docs/rehab-today-tide/coach.html');
            await original.locator('#coTopSearchBtn').tap();
            const source = original.locator('#coMobileSearchPanel');
            await source.waitFor();
            assert.deepEqual(await geometry(history), await geometry(source));
            await original.screenshot({ path: dir + '/reference-' + width + '.png' });
            await original.close();
            await p.screenshot({ path: dir + '/production-' + width + '.png' });
            await input.fill('合成历史');
            await history.getByText('找到 1 条匹配（点击定位原消息）').waitFor();
            assert.equal(await p.evaluate(() => window.__tideColdScans()), 0);
            assert.equal(await history.locator('.coHistoryMark').first().innerText(), '合成历史');
            assert.equal(await history.locator('.coSearchHit small').innerText(), '合成历史 近期锚点 <mark>原文</mark>');
            const include = history.getByRole('checkbox');
            await include.check();
            await history.getByText('找到 2 条匹配（点击定位原消息）').waitFor();
            assert.equal(await active.innerText(), '今日');
            assert.equal(await p.evaluate(() => window.__tideColdScans()), 1);
            await history.getByRole('button', { name: /冷库锚点/ }).tap();
            const target = p.locator('[data-advice-id="tide-history-cold"]');
            await target.waitFor();
            assert.equal(await target.evaluate(n => n === document.activeElement), true);
            await p.screenshot({ path: dir + '/cold-result-' + width + '.png' });
            await history.getByRole('button', { name: '清空搜索', exact: true }).tap();
            assert.equal(await input.inputValue(), '');
            await input.press('Escape');
            await history.waitFor({ state: 'hidden' });
            assert.deepEqual(failures, []);
        } finally { await browser.close(); }
    });
}
