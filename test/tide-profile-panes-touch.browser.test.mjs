// @ts-nocheck
import assert from 'node:assert/strict';
import { tapProfileEntry } from './helpers/tide-profile-nav.mjs';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { before, after } from 'node:test';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
    '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    const f = path.resolve(root, pathname.slice(1) || 'index.html');
    const rel = path.relative(root, f);
    if (rel.startsWith('..') || path.isAbsolute(rel) || !existsSync(f) || !statSync(f).isFile()) return res.writeHead(404).end();
    res.setHeader('content-type', MIME[path.extname(f)] || 'application/octet-stream');
    createReadStream(f).pipe(res);
});
let browser, origin;
before(async () => {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = 'http://127.0.0.1:' + server.address().port;
    ({ browser } = await launchAuditBrowser(chromium));
});
after(async () => {
    try { await browser?.close(); } finally {
        server.closeAllConnections();
        if (server.listening) await new Promise(resolve => server.close(resolve));
    }
});

const pane = (page, id) => page.locator('#profileTideRoot [data-profile-section="' + id + '"]');
async function go(page, id) {
    await tapProfileEntry(page, id);
    await pane(page, id).waitFor();
    return pane(page, id);
}
async function home(page) {
    await page.getByRole('button', { name: '返回我的', exact: true }).tap();
    await pane(page, 'home').waitFor();
}
async function boot(width, height) {
    const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    const outside = [];
    await context.route('**/*', route => {
        if (new URL(route.request().url()).origin === origin) return route.continue();
        if (['fetch', 'xhr'].includes(route.request().resourceType())) outside.push(route.request().method());
        return route.fulfill({ status: 204 });
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(12000);
    await page.goto(origin + '/index.html#/profile');
    await page.waitForFunction(() => window.data?._readyState === 'ready' && window.data._storageMode === 'idb');
    await pane(page, 'home').waitFor();
    if (process.env.TIDE_PROFILE_PANE_CAPTURE === '1') {
        await page.evaluate(() => { window.theme.setPreset('tide'); window.theme.setMode('light'); });
    }
    return { page, context, errors, outside };
}
async function alertAction(page, trigger, pattern) {
    const dialog = page.waitForEvent('dialog').then(async d => {
        assert.match(d.message(), pattern);
        await d.accept();
    });
    await Promise.all([trigger.tap(), dialog]);
}
async function shot(page, name) {
    if (process.env.TIDE_PROFILE_PANE_CAPTURE !== '1') return;
    const dir = path.join(root, '.tmp', 'tide-profile-panes');
    await mkdir(dir, { recursive: true });
    await page.bringToFront();
    await page.screenshot({ path: path.join(dir, name + '.png'), animations: 'disabled' });
}
async function assertTide(page, leaf) {
    await leaf.waitFor();
    assert.equal(await leaf.locator('.md-modal,.md-field,.weightloss-card,.tide-pane-group').count(), 0);
    assert.equal(await page.locator('#profileModal,#rehabWeeklySheet').count(), 0);
    assert.equal(await leaf.evaluate(root => root.classList.contains('pfSectionGroup') &&
        root.scrollWidth <= root.clientWidth + 1 && root.getBoundingClientRect().right <= innerWidth + 1), true);
}

for (const [width, height] of [[390, 844], [820, 1180]]) {
    test('Tide data services ' + width + ': frozen layout, guarded backup and real settings', { timeout: 48_000 }, async () => {
        const { page, context, outside, errors } = await boot(width, height);
        try {
            const network = outside.length;
            const frozen = await context.newPage();
            const verify = async (id, heading) => {
                const area = await go(page, id);
                const live = area.locator('[data-profile-service="' + id + '"]');
                await assertTide(page, live);
                const liveCard = live.locator(':scope > .pfCard').first();
                assert.match(await liveCard.textContent(), heading);
                await frozen.goto(origin + '/docs/rehab-today-tide/profile.html?section=' + id);
                const refCard = frozen.locator('#pfContent > .pfSectionGroup > .pfCard').first();
                await refCard.waitFor();
                if (id === 'sync') {
                    await frozen.locator('#pfSyncMode_none').tap();
                    await frozen.locator('#pfSyncMode_none[aria-pressed="true"]').waitFor();
                    await frozen.locator('#toast.visible').waitFor({ state: 'hidden' });
                    await frozen.evaluate(() => window.scrollTo(0, 0));
                }
                assert.match(await refCard.textContent(), heading);
                const [actual, ref] = await Promise.all([liveCard.boundingBox(), refCard.boundingBox()]);
                assert.ok(Math.abs(actual.x - ref.x) <= 2 && Math.abs(actual.y - ref.y) <= 2 && Math.abs(actual.width - ref.width) <= 2,
                    id + ' first card at ' + width + 'px: ' + JSON.stringify({ actual, ref }));
                await shot(page, id + '-live-' + width);
                await shot(frozen, id + '-frozen-' + width);
                return live;
            };
            const sync = await verify('sync', /数据状态与同步健康/);
            assert.equal(await sync.locator('.pfKvCell').count(), 5);
            assert.equal(await sync.locator('#syncMode').isVisible(), false);
            await sync.getByRole('button', { name: 'WebDAV', exact: true }).tap();
            assert.equal(await sync.locator('#syncSpace option[value="isolated-v2"]').textContent(), '独立同步空间');
            assert.doesNotMatch(await sync.textContent(), /\bSol\b/);
            assert.equal(await sync.locator('#davPass').getAttribute('type'), 'password');
            assert.equal(await sync.getByRole('button', { name: 'WebDAV', exact: true }).getAttribute('aria-pressed'), 'true');
            assert.equal(await page.evaluate(() => window.data.cfg.mode), 'none');
            await sync.getByRole('button', { name: '仅本地', exact: true }).tap();
            await alertAction(page, sync.locator('#pfSyncSaveCfgBtn'), /本地保存/);
            await home(page);
            const backup = await verify('backup', /本地数据摘要与安全导出/);
            const original = await page.evaluate(() => JSON.stringify(window.data.db));
            const file = backup.locator('#backupImportInput');
            await file.setInputFiles({ name: 'synthetic-bad.json', mimeType: 'application/json', buffer: Buffer.from('{"db":[]}', 'utf8') });
            await backup.getByText('校验失败 · 已阻止导入', { exact: true }).waitFor();
            assert.equal(await backup.locator('#pfRestoreMergeBtn, #pfRestoreReplaceBtn').count(), 0);
            await backup.locator('#pfImportCancelBtn').tap();
            const synthetic = { schemaVersion: 1, history: [{ id: 'isolated-profile-proof' }], actions: [], routines: [], dailyPlans: [], health: {} };
            const payload = { db: synthetic, checksum: createHash('sha256').update(JSON.stringify(synthetic)).digest('hex') };
            await file.setInputFiles({ name: 'synthetic-pass.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(payload)) });
            await backup.getByText('校验和匹配。', { exact: true }).waitFor();
            await backup.getByText('请选择恢复方式。确认前不会改动本机数据。').waitFor();
            assert.equal(await backup.locator('#pfRestoreMergeBtn, #pfRestoreReplaceBtn').count(), 2);
            assert.equal(await page.evaluate(() => JSON.stringify(window.data.db)), original);
            await shot(page, 'backup-inspection-live-' + width);
            await backup.locator('#pfImportCancelBtn').tap();
            await home(page);
            const system = await verify('system', /实验功能/);
            const ble = system.getByRole('checkbox', { name: '小米体重秤实验开关' });
            const acp = system.getByRole('checkbox', { name: '远程 ACP 实验开关' });
            assert.equal(await ble.isChecked(), false);
            await ble.check();
            await page.waitForFunction(() => window.data.db?.prefs?.experiments?.miScaleBle === true);
            await acp.check();
            await page.waitForFunction(() => window.data.isAcpPluginEnabled());
            assert.equal(await page.evaluate(() => window.data.db.prefs.experiments.miScaleBle && window.data.isAcpPluginEnabled()), true);
            await ble.uncheck();
            await acp.uncheck();
            await system.getByText(/调试与诊断工具/).tap();
            const diag = JSON.parse(await system.locator('#pfSanitizedDiagOutput').textContent());
            assert.equal(diag.redacted, true);
            assert.match(diag.version, /^\d+$/);
            assert.equal(diag.experiments.acp, false);
            assert.ok(!/(token|password|apikey|https?:)/i.test(JSON.stringify(diag)));
            assert.equal(outside.length, network);
            assert.deepEqual(errors, []);
        } finally { await context.close(); }
    });
}

test('Tide Backup snapshot previews recovery and browser Back cancels without writing', { timeout: 35_000 }, async () => {
    const { page, context, outside, errors } = await boot(390, 844);
    try {
        const baseline = await page.evaluate(async () => {
            const envelope = JSON.stringify({ db: { schemaVersion: 1, history: [{ id: 'ring-synthetic' }], actions: [], routines: [], dailyPlans: [], health: {} } });
            await window.backup.snapshotToRing(new Blob([envelope], { type: 'application/json' }), 'synthetic-ring.json', 'pre-import');
            return JSON.stringify(window.data.db);
        });
        const network = outside.length;
        const room = (await go(page, 'backup')).locator('[data-profile-backup]');
        await room.locator('#pfBackupRefreshRingBtn').tap();
        const item = room.locator('[id^="pfSnapshotRow_"]');
        await item.getByText(/恢复前回退快照/).waitFor();
        await item.tap();
        const dialog = room.locator('dialog#pfServiceSheet');
        await dialog.waitFor();
        await dialog.getByText('请选择恢复方式。确认前不会改动本机数据。').waitFor();
        await dialog.locator('#pfRingRestoreReplaceBtn').tap();
        await dialog.getByRole('button', { name: '确认覆盖本机记录' }).waitFor();
        await dialog.getByText(/此旧备份没有校验和/).waitFor();
        assert.equal(await page.evaluate(() => JSON.stringify(window.data.db)), baseline);
        await page.goBack();
        await dialog.waitFor({ state: 'detached' });
        assert.equal(await item.evaluate(el => document.activeElement === el), true);
        assert.equal(outside.length, network);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('Tide Backup reaches the local restore owner only after an explicit final tap', { timeout: 35_000 }, async () => {
    const { page, context, errors } = await boot(390, 844);
    try {
        await page.evaluate(async () => {
            window.__restoreCalls = [];
            window.backup.applyLocalRestore = (file, mode) => {
                window.__restoreCalls.push([file.name, mode]);
                return Promise.reject(new Error('test-only failure'));
            };
            window.backup.applyRingRestore = (id, mode) => {
                window.__restoreCalls.push([id, mode]);
                return new Promise(resolve => { window.__restoreDone = resolve; });
            };
            const envelope = JSON.stringify({ db: { schemaVersion: 1, history: [{ id: 'ring-bridge-test' }], actions: [], routines: [], dailyPlans: [], health: {} } });
            await window.backup.snapshotToRing(new Blob([envelope], { type: 'application/json' }), 'test-only.json', 'pre-import');
        });
        const room = (await go(page, 'backup')).locator('[data-profile-backup]');
        const file = room.locator('#backupImportInput');
        await file.setInputFiles({ name: 'test-future.json', mimeType: 'application/json',
            buffer: Buffer.from('{"db":{"schemaVersion":999999,"history":[]}}') });
        await room.getByText('请升级应用后再恢复。原数据未更改。').waitFor();
        assert.equal(await room.locator('#pfRestoreMergeBtn, #pfRestoreReplaceBtn').count(), 0);
        await room.locator('#pfImportCancelBtn').tap();
        await file.setInputFiles({ name: 'test-only-local.json', mimeType: 'application/json',
            buffer: Buffer.from('{"db":{"schemaVersion":1,"history":[]}}') });
        await room.getByText('备份不完整，仅可合并。').waitFor();
        assert.equal(await room.locator('#pfRestoreReplaceBtn').count(), 0);
        await room.locator('#pfRestoreMergeBtn').tap();
        const fileConfirm = room.getByRole('dialog', { name: '确认合并到本机' });
        await fileConfirm.getByText(/本机独有记录不会被删除/).waitFor();
        await fileConfirm.getByRole('button', { name: '返回预检' }).tap();
        await fileConfirm.waitFor({ state: 'detached' });
        assert.deepEqual(await page.evaluate(() => window.__restoreCalls), []);
        await room.locator('#pfRestoreMergeBtn').tap();
        const confirmation = room.locator('#pfConfirmLocalRestoreBtn');
        await confirmation.waitFor();
        assert.deepEqual(await page.evaluate(() => window.__restoreCalls), []);
        await confirmation.tap();
        await room.getByText('恢复未完成').waitFor();
        assert.deepEqual(await page.evaluate(() => window.__restoreCalls), [['test-only-local.json', 'merge']]);
        await room.locator('#pfBackupRefreshRingBtn').tap();
        const row = room.locator('[id^="pfSnapshotRow_"]');
        const id = Number((await row.getAttribute('id')).slice('pfSnapshotRow_'.length));
        await row.tap();
        await room.locator('#pfRingRestoreReplaceBtn').tap();
        await confirmation.evaluate(button => { button.click(); button.click(); });
        assert.deepEqual(await page.evaluate(() => window.__restoreCalls), [['test-only-local.json', 'merge'], [id, 'replace']]);
        await room.getByText('正在恢复到本机，请勿关闭页面。').waitFor();
        await page.evaluate(() => window.__restoreDone());
        await room.locator('#pfRestoreReloadBtn').waitFor();
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

for (const [width, height] of [[390, 844], [820, 1180], [1180, 820]]) {
    test('Profile inner editors ' + width + '×' + height + ': real Rx discard and local-only sync', { timeout: 46_000 }, async () => {
        const { page, context, errors, outside } = await boot(width, height);
        try {
            const savedRx = await page.evaluate(() => {
                const d = window.data, week = d.logicalDateKey();
                d.db.health.rehabWeekly = [{
                    id: 'pane-test-rx', rxVersion: 'R8', weekStart: week, visitDate: week,
                    rawText: '隔离验收处方', updatedAt: 102,
                    actions: [{ actionId: 'pane-test-rx-keep', name: '原动作', status: 'dropped', spec: { sets: 1, reps: 1, work: 10, mode: 'hold' } }]
                }];
                d.renderProfilePage();
                return JSON.stringify(d.db.health.rehabWeekly);
            });
            const rxPane = await go(page, 'prescriptions');
            const rx = rxPane.locator('[data-tide-rx]');
            await assertTide(page, rx);
            assert.equal(await rx.locator('#pfRxTab_current').getAttribute('aria-pressed'), 'true');
            assert.equal(await rx.locator('.pfKvCell').count(), 4);
            assert.equal(await rx.locator('.pfDiffItem.conflict').count(), 1);
            await shot(page, 'rx-current-' + width + 'x' + height);
            await rx.locator('#pfRxTab_nl').tap();
            assert.equal(await rx.locator('#rehabSaveBtn').count(), 0);
            assert.equal(await rx.locator('.pfStep').count(), 3);
            await assertTide(page, rx);
            await shot(page, 'rx-' + width + 'x' + height);
            await rx.locator('#rehabPrescriptionText').fill('这是尚未确认的测试草稿，不应写入原处方。');
            await rx.getByRole('button', { name: '取消', exact: true }).tap();
            await rx.getByRole('region', { name: '未保存的更改' }).waitFor();
            await rx.getByRole('button', { name: '继续编辑' }).tap();
            assert.match(await rx.locator('#rehabPrescriptionText').inputValue(), /尚未确认/);
            await rx.getByRole('button', { name: '取消', exact: true }).tap();
            await rx.getByRole('button', { name: '放弃更改' }).tap();
            await rx.locator('#rehabPrescriptionText').waitFor({ state: 'hidden' });
            assert.equal(await page.evaluate(() => JSON.stringify(window.data.db.health.rehabWeekly)), savedRx);
            await home(page);

            const externalBefore = outside.length;
            const syncPane = await go(page, 'sync');
            const form = syncPane.locator('#profileSettings[data-profile-sync]');
            await form.getByRole('button', { name: 'WebDAV', exact: true }).tap();
            await form.locator('#davUrl').fill('https://never-send.invalid/dav');
            assert.equal(await page.evaluate(() => window.data.cfg.mode), 'none');
            await form.getByRole('button', { name: '仅本地', exact: true }).tap();
            const save = form.getByRole('button', { name: /保存同步配置/ });
            assert.equal(await form.locator('#pfSyncSaveCfgBtn[data-sync-save]').count(), 1);
            await alertAction(page, save, /本地保存/);
            assert.equal(await page.evaluate(() => window.data.cfg.mode), 'none');
            assert.equal(await form.locator('#webdavFields').isVisible(), false);
            assert.equal(await form.locator('#syncLegacyActions').isVisible(), false);
            assert.equal(await form.locator('#syncIsolatedActions').isVisible(), false);
            await shot(page, 'sync-' + width + 'x' + height);
            assert.equal(outside.length, externalBefore);
            assert.deepEqual(errors, []);
        } finally { await context.close(); }
    });
}

test('Profile partial Rx commits only after review, and omitted stop survives IndexedDB reload', { timeout: 48_000 }, async () => {
    const { page, context, errors, outside } = await boot(390, 844);
    try {
        const initial = await page.evaluate(async () => {
            const d = window.data, week = d.rehabWeekStart();
            d.db.health.rehabWeekly = [{ id: 'synthetic-merge', weekStart: week, rxVersion: 'R8', visitDate: week,
                actions: [
                    { actionId: 'fixture-a', name: '合成臀桥', status: 'continued', spec: { sets: 3, reps: 0, work: 30, mode: 'hold' } },
                    { actionId: 'fixture-b', name: '合成步行', status: 'watch', spec: { sets: 1, reps: 0, work: 50, mode: 'hold' } },
                    { actionId: 'fixture-c', name: '合成单脚跳', status: 'dropped', spec: null }
                ]
            }];
            await d.save({ render: false });
            window.ai.runJson = async () => ({ value: { actions: [{
                name: '合成臀桥', status: 'progressed', rawDescription: '合成臀桥调整为 1 组 10 秒',
                confidence: 100, spec: { sets: 3, reps: 0, work: 60, mode: 'hold' }
            }] } });
            return JSON.stringify(d.db.health.rehabWeekly);
        });
        const outsideStart = outside.length;
        const room = (await go(page, 'prescriptions')).locator('[data-tide-rx]');
        await room.locator('#pfRxTab_nl').tap();
        await room.locator('#rehabPrescriptionText').fill('合成臀桥调整为 1 组 10 秒');
        await room.locator('#rehabParseBtn').tap();
        await room.locator('[data-tide-protected="true"]').first().waitFor();
        assert.equal(await room.locator('[data-tide-protected="true"]').count(), 2);
        assert.equal(await page.evaluate(() => JSON.stringify(window.data.db.health.rehabWeekly)), initial);
        await room.locator('#pfRxReviewNext').tap();
        await room.locator('#rehabSaveBtn').tap();
        await page.waitForFunction(() => window.data.db.health.rehabWeekly[0]?.updateMode === 'partial');
        await page.evaluate(() => window.data.flush?.());
        await page.reload();
        await page.waitForFunction(() => window.data?.db?.health?.rehabWeekly?.[0]?.updateMode === 'partial');
        const saved = await page.evaluate(() => window.data.db.health.rehabWeekly[0].actions);
        assert.deepEqual(saved.map(x => [x.actionId, x.status, x.spec?.work]), [
            ['fixture-a', 'progressed', 10], ['fixture-b', 'watch', 50], ['fixture-c', 'dropped', undefined]
        ]);
        assert.equal(outside.length, outsideStart);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('Profile Rx tab ignores a closed request resolving or rejecting during a new entry', { timeout: 48_000 }, async () => {
    const { page, context, errors, outside } = await boot(390, 844);
    try {
        const rxPane = await go(page, 'prescriptions');
        const open = () => rxPane.locator('#pfRxTab_nl').tap();
        const modal = rxPane.locator('[data-tide-rx]');
        const raw = modal.locator('#rehabPrescriptionText');
        const parse = modal.locator('#rehabParseBtn');
        const outsideAtStart = outside.length;
        const before = await page.evaluate(() => JSON.stringify(window.data.db.health.rehabWeekly));
        await page.waitForFunction(() => typeof window.ai?.runJson === 'function');
        await page.evaluate(() => {
            window.__rxHeld = [];
            window.ai.runJson = request => new Promise((resolve, reject) => {
                window.__rxHeld.push({ resolve, reject, retry: request.onRetry });
            });
        });
        const drop = async () => {
            await modal.getByRole('button', { name: '取消', exact: true }).tap();
            await modal.getByRole('button', { name: '放弃更改' }).tap();
            await raw.waitFor({ state: 'hidden' });
        };
        for (const rejected of [false, true]) {
            const base = rejected ? 2 : 0;
            await open();
            await raw.fill('旧编辑器，尚未确认。');
            await parse.tap();
            await page.waitForFunction(count => window.__rxHeld.length === count, base + 1);
            await drop();
            await open();
            await raw.fill('新编辑器独立内容。');
            await parse.tap();
            await page.waitForFunction(count => window.__rxHeld.length === count, base + 2);

            await page.evaluate(({ index, rejected }) => {
                const held = window.__rxHeld[index];
                held.retry?.();
                if (rejected) held.reject(new Error('旧请求失败，不应在新表单显示'));
                else held.resolve({ value: { actions: [{ name: '旧动作', status: 'new', confidence: 99 }] } });
            }, { index: base, rejected });
            assert.equal(await parse.isDisabled(), true, 'Old finally must not re-enable the new in-flight parse');
            assert.equal(await page.evaluate(() => window.data._rehabWeeklyDraft), null);
            assert.equal(await modal.locator('#rehabParseStatus').getAttribute('data-state'), 'busy');
            assert.match(await modal.locator('#rehabParseStatus').textContent(), /正在让 AI 解析/);
            await page.evaluate(index => window.__rxHeld[index].resolve({ value: {
                actions: [{ name: '新动作', status: 'new', confidence: 99, spec: { sets: 1, reps: 6, work: 0, mode: 'reps' } }]
            } }), base + 1);
            await modal.locator('[data-rehab-action-index="0"] .pfDiffHead').getByText(/^新动作/).waitFor();
            assert.equal(await page.evaluate(() => window.data._rehabParseOwner), null);
            assert.equal(await modal.locator('#rehabSaveBtn').isVisible(), false);
            assert.match(await page.evaluate(() => window.data._rehabWeeklyDraft.rawText), /新编辑器/);
            assert.deepEqual(await page.evaluate(() => window.data._rehabWeeklyDraft.actions.map(a => a.name)), ['新动作']);
            if (!rejected) {
                await modal.locator('#pfRxReviewNext').tap();
                assert.equal(await modal.locator('#rehabSaveBtn:visible').count(), 1);
                await shot(page, 'rx-review-390x844');
            }
            await drop();
            assert.equal(await page.evaluate(() => JSON.stringify(window.data.db.health.rehabWeekly)), before);
        }
        assert.equal(outside.length, outsideAtStart);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

for (const [width, height] of [[390, 844], [820, 1180]]) {
test('Profile health ' + width + ': save preserves exact-ID provenance on reload, never copies a deleted namesake', { timeout: 40_000 }, async () => {
    const { page, context, errors } = await boot(width, height);
    try {
        await page.evaluate(() => {
            const d = window.data;
            d.db.health.weights = [{ id: 'test-weight', weight: 69.9, date: d.logicalDateKey() }];
            d.db.health.dietGoal = { targetWeight: 66.5 };
            d.db.health.profile = {
                ...(d.db.health.profile || {}), name: '林夏', gender: 'male', age: 31, heightCm: 175,
                conditions: [
                    { id: 'test-keep', label: '隔离医生来源', source: 'doctor', addedAt: '2020-01-02', sourceRecordId: 'fixture-only' },
                    { id: 'test-delete', label: '同名合成记录', source: 'rehab', addedAt: '2019-03-04' }
                ]
            };
            d.renderProfilePage();
        });
        const health = await go(page, 'health-profile');
        const sheet = health.locator('[data-tide-health]');
        await assertTide(page, sheet);
        assert.equal(await sheet.locator('.pfKvGrid').first().locator('.pfKvCell').count(), 4);
        assert.equal(await sheet.locator('.pfGrid2').first().evaluate(n =>
            getComputedStyle(n).gridTemplateColumns.split(' ').length), width === 390 ? 1 : 2);
        await shot(page, 'health-' + width + 'x' + height);
        await sheet.locator('#profAge').fill('39');
        await sheet.locator('#pfDirtyBar').getByRole('button', { name: '放弃修改' }).tap();
        await page.waitForFunction(() => document.querySelector('#profAge')?.value === '31');
        assert.equal(await page.evaluate(() => window.data.db.health.profile.age), 31);
        await sheet.locator('#profAge').fill('42');
        await sheet.locator('[data-condition-id="test-delete"]').tap();
        const child = sheet.locator('dialog#pfHealthDetail[open]');
        await child.waitFor();
        assert.equal(await child.evaluate(n => n.scrollWidth <= n.clientWidth + 1 &&
            n.getBoundingClientRect().right <= innerWidth + 1 && n.getBoundingClientRect().bottom <= innerHeight + 1), true);
        await shot(page, 'health-condition-' + width + 'x' + height);
        await alertAction(page, child.getByRole('button', { name: '删除此诊断' }), /当前草稿/);
        await sheet.locator('#pfAddConditionBtn').tap();
        await child.locator('#pfCondLabel').fill('同名合成记录');
        await child.getByRole('button', { name: '保存诊断' }).tap();
        assert.equal(await page.evaluate(() => window.data.db.health.profile.conditions[1].id), 'test-delete');
        await sheet.locator('#pfDirtyBar').getByRole('button', { name: '保存更改' }).tap();
        await page.waitForFunction(() => document.querySelector('[data-tide-health]')?.dataset.tideDirty === 'false'
            && window.data.db.health.profile.age === 42);
        await page.evaluate(() => window.data.flush?.());
        await page.reload();
        await page.waitForFunction(() => window.data?.db?.health?.profile?.age === 42);
        const list = await page.evaluate(() => window.data.db.health.profile.conditions);
        assert.equal(await page.evaluate(() => window.data.db.health.weights[0].weight), 69.9);
        assert.equal(list.length, 2);
        assert.ok(!list.some(item => item.id === 'test-delete'));
        const exact = list.find(item => item.id === 'test-keep');
        assert.deepEqual([exact.source, exact.addedAt, exact.sourceRecordId], ['doctor', '2020-01-02', 'fixture-only']);
        const namesake = list.find(item => item.label === '同名合成记录');
        assert.ok(namesake.id && namesake.id !== 'test-delete');
        assert.equal(namesake.source, undefined);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('Profile body goal ' + width + ': uses compact real time and frequency fields and saves a five-day choice', { timeout: 40_000 }, async () => {
    const { page, context, errors, outside } = await boot(width, height);
    try {
        await page.evaluate(() => {
            window.data.db.health.height = 175;
            window.ai.bodyGoalPlan = async input => {
                window.__tideBodyInput = input;
                return { value: { custom: { days: 5, feasibility: 'feasible', dailyCal: 1840,
                    proteinGoal: 108, carbGoal: 180, fatGoal: 65, deficit: 180 } } };
            };
        });
        const goal = await go(page, 'goals');
        const form = goal.locator('[data-tide-goals]');
        const time = form.locator('.pfGoalInlineInputs #planTrainMin');
        const frequency = form.locator('.pfGoalInlineInputs #planWeeklyFreq');
        await time.waitFor();
        await assertTide(page, form);
        assert.equal(await form.locator('.pfBodyCycleBox .tideChip').count(), 6);
        const [a,b] = await Promise.all([time.boundingBox(), frequency.boundingBox()]);
        assert.ok(Math.abs(a.y - b.y) <= 1 && a.x + a.width <= b.x);
        await time.scrollIntoViewIfNeeded();
        await shot(page, 'goal-budget-' + width + 'x' + height);
        await time.fill('20');
        await frequency.fill('2');
        await form.locator('#planCurrentWeight').fill('70');
        await form.locator('#planTargetWeight').fill('69.8');
        await form.locator('#planCycleDays').fill('5');
        await form.locator('#planNotes').fill('合成测试补充说明');
        await form.locator('#planActivity').selectOption('light');
        const requests = outside.length;
        await form.getByRole('button', { name: /AI 预览减重方案/ }).tap();
        await form.locator('#planPreview').waitFor();
        const input = await page.evaluate(() => window.__tideBodyInput);
        assert.deepEqual([input.desiredDurationDays, input.dailyTrainMin, input.weeklyFreq, input.notes, input.activityLevel], [5, 20, 2, '合成测试补充说明', 'light']);
        assert.equal(await page.evaluate(() => !!window.data.db.health.dietGoal), false);
        assert.deepEqual(await page.evaluate(() => {
            const draft = window.data.db.health.bodyPlan.meta;
            return [draft.dailyTrainMin, draft.weeklyFreq];
        }), [undefined, undefined], 'Successful preview preserves its old DB shape, without unconfirmed time/frequency');
        // Draft survives navigation separately from the unconfirmed nutrition target.
        await home(page);
        await go(page, 'goals');
        assert.equal(await time.inputValue(), '20');
        assert.equal(await frequency.inputValue(), '2');
        assert.equal(await form.locator('#planNotes').inputValue(), '合成测试补充说明');
        assert.equal(await form.locator('#planActivity').inputValue(), 'light');
        await form.getByRole('button', { name: '关闭预览' }).tap();
        assert.equal(await page.evaluate(() => window.data._bodyBudgetPreview), null);
        await time.fill('25');
        await frequency.fill('4');
        await form.getByRole('button', { name: /AI 预览减重方案/ }).tap();
        const apply = form.locator('#planPreview [data-apply-pace]');
        await apply.waitFor();
        await alertAction(page, apply, /已应用/);
        await page.evaluate(() => window.data.flush?.());
        await page.reload();
        await page.waitForFunction(() => window.data?.db?.health?.dietGoal?.source === 'user_custom_cycle');
        assert.deepEqual(await page.evaluate(() => {
            const g = window.data.db.health.dietGoal;
            return [g.source, g.desiredDurationDays, g.dailyCal, g.dailyTrainMin, g.weeklyFreq];
        }), ['user_custom_cycle', 5, 1840, 25, 4]);
        assert.equal(await page.locator('#planTrainMin').inputValue(), '25');
        assert.equal(await page.locator('#planWeeklyFreq').inputValue(), '4');
        assert.equal(outside.length, requests);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

}
