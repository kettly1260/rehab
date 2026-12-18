// @ts-nocheck
import assert from 'node:assert/strict';
import { tapProfileEntry } from './helpers/tide-profile-nav.mjs';
import { createRequire } from 'node:module';
import { mkdtemp, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../', import.meta.url));
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
    '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };
const sizes = [{ width: 390, height: 844 }, { width: 531, height: 1213 },
    { width: 820, height: 1180 }, { width: 1180, height: 820 }, { width: 390, height: 440 }];
const profile = '#profileTideRoot';
const pane = (page, id) => page.locator(profile + ' [data-profile-section="' + id + '"]');
const focus = locator => locator.evaluate(el => document.activeElement === el);

async function serve() {
    const css = await readFile(path.join(root, 'build/generated.css'), 'utf8');
    assert.match(css, /Tide Provider Managers/, 'Use the real generated CSS; do not inject test styles');
    const server = createServer(async (req, res) => {
        try {
            const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
            const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).slice(1);
            if (rel.split(/[\\/]/).some(part => part.startsWith('.')) ||
                !/^(?:(?:src|build|css-src|lib|assets|storage|i18n)\/|[\w.-]+$)/.test(rel)) {
                res.writeHead(403).end();
                return;
            }
            const body = await readFile(path.join(root, rel));
            res.writeHead(200, { 'content-type': MIME[path.extname(rel)] || 'application/octet-stream',
                'cache-control': 'no-store' }).end(body);
        } catch {
            if (!res.headersSent) res.writeHead(404);
            res.end();
        }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    return { server, origin: 'http://127.0.0.1:' + server.address().port };
}

async function compareSizes(page, panel, proof, name) {
    for (const viewport of sizes) {
        await page.setViewportSize(viewport);
        const geometry = await panel.evaluate(frame => {
            const body = frame.querySelector('.ai-provider-manager-body');
            const bar = frame.querySelector('.tide-provider-savebar');
            if (innerHeight < 500) body.scrollTop = body.scrollHeight;
            const bounds = el => el.getBoundingClientRect();
            const rect = bounds(frame), footer = bounds(bar);
            return {
                viewport: [innerWidth, innerHeight],
                frame: [rect.x, rect.y, rect.width, rect.bottom],
                footer: [footer.top, footer.bottom, getComputedStyle(bar).position, document.elementFromPoint(footer.x + footer.width / 2, footer.bottom - 12)?.closest('.tide-provider-savebar') === bar],
                overflow: body.scrollWidth - body.clientWidth,
                tall: body.scrollHeight > body.clientHeight,
                targets: [...frame.querySelectorAll('.ai-provider-manager-bar button, .tide-provider-savebar button')]
                    .map(node => [bounds(node).width, bounds(node).height])
            };
        });
        const [x, y, width, bottom] = geometry.frame;
        const [top, end, position, reachable] = geometry.footer;
        assert.deepEqual(geometry.viewport, [viewport.width, viewport.height]);
        assert.ok(x >= -1 && y >= -1 && Math.abs(width - Math.min(680, viewport.width)) <= 1 && bottom <= viewport.height + 1, JSON.stringify(geometry));
        assert.ok(top >= 0 && end <= bottom + 1 && position === 'sticky' && reachable, JSON.stringify(geometry));
        assert.ok(geometry.overflow <= 1 && geometry.targets.every(([w, h]) => w >= 44 && h >= 44), JSON.stringify(geometry));
        if (viewport.height === 440) assert.equal(geometry.tall, true, 'Compact viewport remains independently scrollable');
        if (viewport.width === 390 && viewport.height === 844 || viewport.width === 820) {
            await page.screenshot({ path: path.join(proof, name + '-' + viewport.width + '.png'), animations: 'disabled' });
        }
    }
    await page.setViewportSize(sizes[0]);
}

test('real Profile opens the single Tide AI and search managers; cancel/back do not save drafts or connect', async () => {
    const { server, origin } = await serve();
    let browser;
    try {
        ({ browser } = await launchAuditBrowser(require('playwright').chromium));
        const context = await browser.newContext({ viewport: sizes[0], hasTouch: true, isMobile: true,
            colorScheme: 'light', reducedMotion: 'reduce', serviceWorkers: 'block' });
        const outside = [];
        await context.route('**/*', route => {
            const request = route.request(), target = new URL(request.url());
            if (target.origin === origin) return route.continue();
            if (target.hostname !== 'me.kis.v2.scr.kaspersky-labs.com' || request.resourceType() !== 'script') {
                outside.push(target.origin + ' (' + request.resourceType() + ')');
            }
            return route.abort();
        });
        const page = await context.newPage();
        page.setDefaultTimeout(6000);
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(origin + '/#/profile', { waitUntil: 'domcontentloaded' });
        await pane(page, 'home').waitFor();
        await page.waitForFunction(() => window.aiProviderManager && window.searchSettings);
        const proof = await mkdtemp(path.join(tmpdir(), 'rehab-provider-tide-'));
        const fixture = await page.evaluate(async () => {
            const metadata = { ...window.searchStore.getConfig(), searchProviders: [{
                id: 'local-display-search', type: 'tavily', name: '合成搜索服务',
                enabled: true, archived: false, options: { maxResults: 5, timeoutMs: 8000 }
            }] };
            await window.ai.idbSet('rehab_pro_search_cfg', JSON.stringify(metadata));
            await window.searchStore.init();
            window.ai.cfg.profiles = [{ id: 'local-display-ai', provider: 'openai', name: '合成供应商',
                enabled: true, baseUrl: 'https://provider.example.invalid/v1' }];
            window.data.db.prefs.experiments = { ...window.data.db.prefs.experiments, acpAgent: true };
            window.ai.cfg.acpPluginEnabled = true;
            return JSON.stringify([window.ai.cfg.profiles, window.searchStore.config.searchProviders]);
        });

        assert.equal(await page.locator(profile).evaluate(root => !root.dispatchEvent(new CustomEvent('rehab:profile-open-detail', {
            cancelable: true, detail: { id: 'ai-providers' }
        }))), true, 'The shared scoped entry actually opens the same Profile detail');
        await pane(page, 'ai-providers').waitFor();
        const aiTrigger = pane(page, 'ai-providers').getByRole('button', { name: '打开供应商管理' });
        const initialTrigger = await aiTrigger.elementHandle();
        await aiTrigger.tap();
        const provider = page.locator('#aiProviderManager');
        await provider.waitFor();
        assert.equal(await page.locator('.ai-provider-manager:not(.hidden)').count(), 1);
        const addAI = provider.getByRole('button', { name: '添加供应商' });
        await addAI.tap();
        assert.equal(await focus(provider.getByRole('heading', { name: '添加供应商' })), true);
        const interfaceType = provider.getByLabel('接口类型');
        assert.deepEqual(await interfaceType.locator('option').evaluateAll(options => options.map(el => el.value)),
            ['openai', 'openai-responses', 'claude', 'gemini', 'acp']);
        await interfaceType.selectOption('acp');
        const workDirectory = provider.getByLabel('远端工作目录 cwd（可选）');
        await workDirectory.waitFor();
        assert.equal(await provider.getByLabel('鉴权 Token（可选）').getAttribute('type'), 'password');
        await interfaceType.selectOption('openai-responses');
        await workDirectory.waitFor({ state: 'hidden' });
        assert.equal(await provider.getByRole('group', { name: '连接与凭据' }).getByLabel('API Key').getAttribute('type'), 'password');
        await provider.getByLabel('供应商名称').fill('未保存的界面样本');
        await compareSizes(page, provider, proof, 'ai');
        await provider.getByRole('button', { name: '取消' }).tap();
        assert.equal(await focus(addAI), true);
        assert.equal(await provider.locator('input[type="password"]').count(), 0);

        const searchAI = provider.getByRole('searchbox', { name: '搜索供应商' });
        await searchAI.fill('合成');
        const rowAI = provider.getByRole('button', { name: /合成供应商/ });
        await rowAI.tap();
        await provider.getByRole('heading', { name: '合成供应商' }).waitFor();
        await page.goBack();
        await rowAI.waitFor();
        assert.equal(await searchAI.inputValue(), '合成');
        assert.equal(await focus(rowAI), true);
        await provider.getByRole('button', { name: '关闭' }).tap();
        await provider.waitFor({ state: 'hidden' });
        assert.equal(await aiTrigger.evaluate((node, original) =>
            node === original && document.activeElement === original, initialTrigger), true,
        'Browser Back retains the actual Profile launcher as the focus target');

        await page.locator(profile).getByRole('button', { name: '返回我的' }).tap();
        await pane(page, 'home').waitFor();
        await tapProfileEntry(page, 'ai-search');
        const searchTrigger = pane(page, 'ai-search').getByRole('button', { name: '打开搜索服务设置' });
        await searchTrigger.tap();
        const search = page.locator('#searchProviderManager');
        await search.waitFor();
        assert.equal(await page.locator('.ai-provider-manager:not(.hidden)').count(), 1);
        const addSearch = search.getByRole('button', { name: '添加搜索服务' });
        await addSearch.tap();
        assert.equal(await focus(search.getByRole('heading', { name: '添加搜索服务' })), true);
        const searchType = search.getByRole('group', { name: '名称与类型' }).getByRole('combobox', { name: '类型' });
        await searchType.waitFor();
        assert.deepEqual(await searchType.locator('option').evaluateAll(options => options.map(el => el.value)),
            ['tavily', 'brave', 'exa', 'jina', 'serper', 'searxng', 'duckduckgo']);
        assert.equal(await search.getByLabel('API Key').getAttribute('type'), 'password');
        await searchType.selectOption('searxng');
        await search.getByLabel('SearXNG 地址').fill('https://search.example.invalid');
        assert.equal(await search.getByLabel('API Key').isVisible(), false);
        await searchType.selectOption('duckduckgo');
        assert.equal(await search.getByLabel('SearXNG 地址').isVisible(), false);
        await searchType.selectOption('tavily');
        await search.getByLabel('API Key').waitFor();
        await compareSizes(page, search, proof, 'search');
        await search.getByRole('button', { name: '取消' }).tap();
        await addSearch.waitFor();
        assert.equal(await focus(addSearch), true);
        const rowSearch = search.getByRole('button', { name: '管理 合成搜索服务' });
        await rowSearch.tap();
        await search.getByRole('heading', { name: '编辑搜索服务' }).waitFor();
        await search.getByRole('button', { name: '返回', exact: true }).tap();
        await rowSearch.waitFor();
        assert.equal(await focus(rowSearch), true);
        await search.getByRole('button', { name: '返回', exact: true }).tap();
        await search.waitFor({ state: 'hidden' });
        assert.equal(await focus(searchTrigger), true);
        assert.equal(await page.locator('.ai-provider-manager input[type="password"]').count(), 0);
        assert.equal(await page.evaluate(() => JSON.stringify([window.ai.cfg.profiles, window.searchStore.config.searchProviders])), fixture);
        assert.deepEqual(errors, []);
        assert.deepEqual(outside, [], 'No real provider request/validation');
        console.log('Tide provider manager screenshots: ' + proof);
    } finally {
        await browser?.close();
        server.closeAllConnections?.();
        await new Promise(resolve => server.close(resolve));
    }
});
