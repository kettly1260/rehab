// @ts-nocheck
/**
 * Opt-in only; never starts services during the standard test suite.
 * From the repository root with Playwright, Edge/Chromium and rclone on PATH:
 * node test/fixtures/sol-sync-v2-browser-proof.mjs --ref <commit-hash> [webdav|s3]
 *
 * Both app versions are read from Git, never from mutable worktree files. Uses
 * synthetic data in fresh touch-enabled browser contexts. Native rclone gets
 * only non-personal probes from the new client if conditional writes are
 * unsupported. A separate test namespace simulates a strong ETag/CAS gateway
 * over the same real transport. This is not a real-device or cloud-service test.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomBytes, createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';
import { launchAuditBrowser } from '../helpers/browser-launch.mjs';

const hash = (b) => createHash('sha256').update(b).digest('hex');
const url = (s) => 'http://127.0.0.1:' + s.address().port;
const listen = async (s) => {
    s.listen(0, '127.0.0.1');
    await once(s, 'listening');
    return s;
};
const close = (s) =>
    new Promise((r) => {
        s.close(r);
        s.closeAllConnections();
    });
const readBody = async (stream) => {
    const blocks = [];
    for await (const chunk of stream) blocks.push(chunk);
    return Buffer.concat(blocks);
};
const [flag, requested, modeArg, ...extra] = process.argv.slice(2);
if (
    flag !== '--ref' ||
    !/^[a-f0-9]{7,40}$/i.test(requested || '') ||
    extra.length ||
    (modeArg && !['webdav', 's3'].includes(modeArg))
) {
    throw new Error(
        'Usage: node test/fixtures/sol-sync-v2-browser-proof.mjs --ref <commit-hash> [webdav|s3]',
    );
}
const resolveCommit = (ref) =>
    execFileSync('git', ['rev-parse', '--verify', ref + '^{commit}'], { encoding: 'utf8' }).trim();
const oldRef = resolveCommit('15fb6dc'),
    solRef = resolveCommit(requested);
assert.notEqual(oldRef, solRef, 'Select a Sol commit, not the legacy baseline.');
const assets = (ref) => {
    const git = (args) => execFileSync('git', args, { maxBuffer: 60 * 1024 * 1024 });
    const items = git(['ls-tree', '-rz', '--name-only', ref])
        .toString()
        .split('\0')
        .filter(
            (f) =>
                !/[\r\n]/.test(f) &&
                (/^[\w.-]+\.(m?js|ico|css)$/.test(f) ||
                    ['index.html', 'manifest.json'].includes(f) ||
                    /^(assets|build|storage|lib|i18n|css-src|src)\//.test(f)),
        );
    const bulk = execFileSync('git', ['cat-file', '--batch'], {
        input: items.map((f) => ref + ':' + f + '\n').join(''),
        maxBuffer: 60 * 1024 * 1024,
    });
    const m = new Map();
    let at = 0;
    for (const f of items) {
        const end = bulk.indexOf(10, at);
        const size = Number(bulk.subarray(at, end).toString().split(' ').at(-1));
        assert.ok(
            end >= at && Number.isSafeInteger(size) && size >= 0 && end + 1 + size < bulk.length,
            'invalid Git object: ' + f,
        );
        m.set('/' + f, bulk.subarray(end + 1, end + 1 + size));
        at = end + size + 2;
    }
    return m;
};
const mime = {
    '.js': 'text/javascript',
    '.mjs': 'text/javascript',
    '.html': 'text/html',
    '.css': 'text/css',
    '.json': 'application/json',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.woff2': 'font/woff2',
};

const servers = [];
const appFiles = assets(oldRef),
    solFiles = assets(solRef);
const buildId = (files) =>
    files
        .get('/sw.js')
        ?.toString()
        .match(/training-assistant-v\d+/)?.[0];
assert.equal(buildId(appFiles), 'training-assistant-v501');
assert.ok(
    solFiles.get('/index.html')?.includes('id="syncSpace"'),
    'The chosen commit has no Sol sync-space UI.',
);
console.log('legacy', oldRef, buildId(appFiles), 'Sol', solRef, buildId(solFiles));
console.log(
    'transport',
    execFileSync('rclone', ['version'], { encoding: 'utf8', windowsHide: true }).split(/\r?\n/)[0],
);
async function app(files) {
    const s = await listen(
        http.createServer((req, res) => {
            const f = req.url.split('?')[0];
            if (req.method !== 'GET' || !f.startsWith('/') || f.includes('..')) {
                res.writeHead(403);
                res.end();
                return;
            }
            const bytes = files.get(f);
            if (!bytes) {
                res.writeHead(404);
                res.end();
                return;
            }
            res.writeHead(200, {
                'content-type':
                    (mime[path.extname(f)] || 'application/octet-stream') + '; charset=utf-8',
                'cache-control': 'no-store',
            });
            res.end(bytes);
        }),
    );
    servers.push(s);
    return url(s);
}
let oldOrigin, solOrigin, browser;
async function run(mode) {
    const s3 = mode === 's3',
        note = (...args) => console.log(mode, ...args);
    const strictName = 'soltrial-dual',
        nativeName = 'soltrial-native';
    const root = '/' + strictName + '/' + (s3 ? 'rehab/' : ''),
        isolated = root + 'sol-v2/';
    const nativeRoot = '/' + nativeName + '/' + (s3 ? 'rehab/' : '') + 'sol-v2/';
    const manifest = isolated + 'manifest.json';
    const user = 'SOL' + randomBytes(8).toString('hex'),
        pass = randomBytes(25).toString('hex');
    const auth = 'Basic ' + Buffer.from(user + ':' + pass).toString('base64');
    const redact = (s) =>
        String(s)
            .replaceAll(user, '[fixture]')
            .replaceAll(pass, '[fixture]')
            .replaceAll(auth, '[fixture]');
    const events = [],
        warnings = [],
        dialogs = [],
        contexts = [];
    const tags = new Map(),
        writes = new Map();
    const dir = fs.mkdtempSync(path.resolve('.tmp', 'sol-sync-browser-'));
    const temp = path.join(dir, 'remote');
    let rclone,
        gateway,
        base,
        hold,
        inject503 = false;
    let chain = Promise.resolve();
    const onExit = () => {
        if (rclone && rclone.exitCode === null && rclone.signalCode === null) rclone.kill();
    };
    process.on('exit', onExit);
    const arm = () => {
        let enter, release;
        const entered = new Promise((r) => (enter = r)),
            released = new Promise((r) => (release = r));
        hold = { enter, released };
        return { entered, release };
    };
    const isProbe = (key) => /\/sol-v2\/sol-probe-[0-9a-f]{32}\.json$/.test(key);
    const summary = (es) =>
        es.reduce((a, e) => {
            const k = e.method + ':' + e.status;
            a[k] = (a[k] || 0) + 1;
            return a;
        }, {});
    try {
        const reserve = await listen(http.createServer()),
            port = reserve.address().port;
        await close(reserve);
        const addr = '127.0.0.1:' + port;
        if (!s3)
            for (const n of [strictName, nativeName])
                fs.mkdirSync(path.join(temp, n), { recursive: true });
        const args = s3
            ? ['serve', 's3', ':memory:', '--auth-key', user + ',' + pass, '--no-checksum=false']
            : ['serve', 'webdav', temp, '--user', user, '--pass', pass];
        rclone = spawn(
            'rclone',
            [
                ...args,
                '--config',
                path.join(dir, 'empty.conf'),
                '--addr',
                addr,
                '--cache-dir',
                path.join(dir, 'cache'),
                '--log-level',
                'ERROR',
            ],
            {
                env: Object.fromEntries(
                    Object.entries(process.env).filter(([k]) => !/^RCLONE_|_PROXY$/i.test(k)),
                ),
                windowsHide: true,
                stdio: ['ignore', 'ignore', 'pipe'],
            },
        );
        rclone.stderr.on('data', () => {});
        let boot;
        for (let i = 0; i < 60 && rclone.exitCode === null; i++) {
            try {
                const r = await fetch('http://' + addr + '/');
                boot = r.status;
                await r.arrayBuffer();
                break;
            } catch {
                await sleep(100);
            }
        }
        assert.ok(boot >= 400, 'unsigned loopback probe status: ' + boot);
        note('rclone loopback unsigned', boot);
        const forward = (req, bytes) =>
            new Promise((resolve, reject) => {
                const upstream = http.request(
                    {
                        host: '127.0.0.1',
                        port,
                        path: req.url,
                        method: req.method,
                        headers: req.headers,
                    },
                    async (res) => {
                        try {
                            resolve({
                                status: res.statusCode,
                                bytes: await readBody(res),
                                etag: res.headers.etag,
                                type: res.headers['content-type'],
                            });
                        } catch (e) {
                            reject(e);
                        }
                    },
                );
                upstream.setTimeout(5000, () => upstream.destroy(new Error('rclone timeout')));
                upstream.on('error', reject);
                upstream.end(bytes);
            });
        gateway = await listen(
            http.createServer(async (req, res) => {
                try {
                    const o = req.headers.origin;
                    if (
                        ![oldOrigin, solOrigin].includes(o) ||
                        !/^\/soltrial-(dual|native)\/[\w./-]*$/.test(req.url) ||
                        req.url.includes('..')
                    ) {
                        res.writeHead(403);
                        res.end();
                        return;
                    }
                    for (const [k, v] of Object.entries({
                        'access-control-allow-origin': o,
                        'access-control-allow-headers':
                            'authorization,content-type,if-match,if-none-match,x-amz-date,x-amz-content-sha256,depth',
                        'access-control-allow-methods': 'GET,HEAD,PUT,OPTIONS,MKCOL,PROPFIND',
                        'access-control-expose-headers': 'ETag',
                        'cache-control': 'no-store',
                    }))
                        res.setHeader(k, v);
                    if (req.method === 'OPTIONS') {
                        res.writeHead(204);
                        res.end();
                        return;
                    }
                    const key = req.url,
                        method = req.method,
                        old = o === oldOrigin,
                        strict = key.startsWith('/' + strictName + '/');
                    const im = req.headers['if-match'],
                        ino = req.headers['if-none-match'];
                    const bytes = await readBody(req);
                    const event = {
                        old,
                        method,
                        key,
                        condition: im ? 'match' : ino ? 'create' : '',
                        status: null,
                    };
                    events.push(event);
                    const reply = (code, body, tag, type) => {
                        event.status = code;
                        if (tag) res.setHeader('etag', tag);
                        if (type) res.setHeader('content-type', type);
                        res.writeHead(code);
                        res.end(body);
                    };
                    if (s3) {
                        assert.ok(
                            req.headers.authorization?.startsWith('AWS4-HMAC-SHA256 '),
                            'unsigned request',
                        );
                        if (!old && event.condition) {
                            const signed =
                                req.headers.authorization
                                    .match(/SignedHeaders=([^,]+)/)?.[1]
                                    .split(';') || [];
                            assert.ok(
                                signed.includes(im ? 'if-match' : 'if-none-match'),
                                'condition not signed',
                            );
                        }
                    } else assert.ok(req.headers.authorization === auth, 'incorrect basic auth');
                    if (method === 'PUT') {
                        assert.ok(
                            !bytes.includes(pass) && !bytes.includes(user),
                            'credential in upload',
                        );
                        if (!strict && !(old && s3 && key === '/' + nativeName + '/'))
                            assert.ok(isProbe(key), 'non-probe upload to native rclone');
                        if (isProbe(key)) {
                            const probe = JSON.parse(bytes);
                            assert.deepEqual(Object.keys(probe).sort(), ['id', 'value']);
                            assert.ok(
                                key.endsWith('sol-probe-' + probe.id + '.json') &&
                                    [1, 2, 3, 4].includes(probe.value),
                            );
                            event.value = probe.value;
                        }
                        if (!old) assert.ok(event.condition, 'unconditional client PUT');
                    }
                    if (key === manifest && method === 'PUT' && hold) {
                        const pause = hold;
                        hold = null;
                        pause.enter();
                        await pause.released;
                    }
                    // Serialize the strict gateway's compare-and-write only. No changes to the real signed request.
                    const handle = async () => {
                        if (key === manifest && method === 'PUT' && inject503) return reply(503);
                        if (
                            strict &&
                            method === 'PUT' &&
                            ((ino === '*' && tags.has(key)) || (im && tags.get(key) !== im))
                        )
                            return reply(412);
                        const out = await forward(req, bytes);
                        let tag = out.etag;
                        if (
                            strict &&
                            out.status >= 200 &&
                            out.status < 300 &&
                            ['GET', 'PUT'].includes(method) &&
                            !key.endsWith('/')
                        ) {
                            tag = '"' + hash(method === 'PUT' ? bytes : out.bytes) + '"';
                            if (method === 'PUT') {
                                tags.set(key, tag);
                                writes.set(key, (writes.get(key) || 0) + 1);
                            } else
                                assert.equal(
                                    tag,
                                    tags.get(key),
                                    'rclone readback disagrees with successful write',
                                );
                        }
                        return reply(out.status, out.bytes, tag, out.type);
                    };
                    const task = chain.then(handle);
                    chain = task.catch(() => {});
                    await task;
                } catch (e) {
                    warnings.push('gateway ' + redact(e.message).slice(0, 140));
                    if (!res.headersSent) res.writeHead(500);
                    res.end();
                }
            }),
        );
        base = url(gateway);

        const save = async (p) => {
            await p.locator('button[onclick="sync.saveConfig()"]').tap();
            assert.equal(await p.evaluate(() => window.data.cfg.mode), mode);
        };
        const setup = async (p, name, isolatedSpace = false) => {
            await p.locator('#syncMode').selectOption(mode);
            const fields = s3
                ? {
                      s3Endpoint: base,
                      s3Key: user,
                      s3Secret: pass,
                      s3Bucket: name,
                      s3Region: 'us-east-1',
                  }
                : { davUrl: base, davUser: user, davPass: pass, davPath: name };
            for (const [id, value] of Object.entries(fields)) await p.locator('#' + id).fill(value);
            const isSol = p.url().startsWith(solOrigin + '/');
            if (isSol) {
                if (!isolatedSpace)
                    assert.equal(await p.locator('#syncSpace').inputValue(), 'legacy-readonly');
                await p
                    .locator('#syncSpace')
                    .selectOption(isolatedSpace ? 'isolated-v2' : 'legacy-readonly');
            }
            await save(p);
            if (isSol) {
                assert.equal(
                    await p.evaluate(() => window.data.cfg.solSyncSpace === 'isolated-v2'),
                    isolatedSpace,
                );
                assert.equal(await p.locator('#syncLegacyActions').isVisible(), !isolatedSpace);
                assert.equal(await p.locator('#syncIsolatedActions').isVisible(), isolatedSpace);
                assert.ok(
                    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
                    'horizontal overflow',
                );
            }
        };
        const device = async (old, w, h, name = strictName, isolatedSpace = false) => {
            const origin = old ? oldOrigin : solOrigin;
            const ctx = await browser.newContext({
                viewport: { width: w, height: h },
                hasTouch: true,
                isMobile: true,
                serviceWorkers: 'block',
            });
            contexts.push(ctx);
            await ctx.route('**/*', (route) => {
                const req = route.request(),
                    u = new URL(req.url());
                if ([origin, base].includes(u.origin)) return route.continue();
                if (['xhr', 'fetch'].includes(req.resourceType()))
                    warnings.push('external network request denied');
                return route.abort();
            });
            const p = await ctx.newPage();
            p.setDefaultTimeout(12000);
            p.on('pageerror', (e) => warnings.push('page ' + redact(e.message).slice(0, 120)));
            p.on('dialog', async (d) => {
                if (d.type() !== 'alert')
                    dialogs.push(d.type() + ':' + redact(d.message()).slice(0, 60));
                await d.dismiss();
            });
            await p.goto(origin + '/index.html', { waitUntil: 'domcontentloaded' });
            await p.waitForFunction(() => window.data?._readyState === 'ready' && window.rehabV7);
            await p.locator('.nav-item[data-v7-page="profile"]').tap();
            await p.getByRole('button', { name: /设备与同步/ }).tap();
            await setup(p, name, isolatedSpace);
            return p;
        };
        const t = Math.floor(Date.now() / 300000) * 300000 - 300000;
        const seed = async (p, ids, rx = '', oldQueue = false) => {
            await p.evaluate(
                async ({ ids, rx, oldQueue, t }) => {
                    clearTimeout(window.sync.__pushTimer);
                    await window.data.flush();
                    const d = window.data.db,
                        day = new Date(t).toISOString().slice(0, 10);
                    d.actions = [];
                    d.history = ids.map((id) => ({
                        id,
                        updatedAt: t + 1000,
                        duration: 60,
                        dayKey: day,
                        deleted: false,
                    }));
                    d.routines = [];
                    d.dailyPlans = [];
                    d.workoutDrafts = [];
                    d.progressionChains = [];
                    d.health = {
                        weights: [],
                        foodLogs: [],
                        exerciseLogs: [],
                        reports: [],
                        rehabWeekly: [],
                        prescriptionActions: [],
                        aiAdviceChat: [],
                    };
                    if (rx)
                        d.health.rehabWeekly = [
                            {
                                id: 'fixture-week',
                                weekStart: day,
                                updatedAt: t + 1000,
                                actions: [
                                    {
                                        name: 'fixture',
                                        prescriptionActionId: 'fixture-rx',
                                        status: rx,
                                        spec: { sets: 1, work: 10, reps: 0 },
                                    },
                                ],
                            },
                        ];
                    d.syncMeta = { lastArchiveDate: new Date().toISOString().slice(0, 10) };
                    if (oldQueue)
                        d.syncMeta.pendingQueue = [
                            {
                                remotePath: 'manifest.json',
                                payload: { staleManifestSentinel: true },
                                reason: 'etag_conflict',
                            },
                        ];
                    window.data.save({ render: false, sync: false });
                    await window.data.flush();
                    clearTimeout(window.sync.__pushTimer);
                },
                { ids, rx, oldQueue, t },
            );
        };
        const edit = (p, id, sec, drop = false) =>
            p.evaluate(
                async ({ id, t, sec, drop }) => {
                    const d = window.data.db,
                        ts = t + sec * 1000;
                    d.history.push({
                        id,
                        updatedAt: ts,
                        duration: 45,
                        dayKey: new Date(t).toISOString().slice(0, 10),
                        deleted: false,
                    });
                    if (drop) {
                        const h = d.history.find((x) => x.id === 'fixture-delete');
                        h.deleted = true;
                        h.deletedAt = h.updatedAt = ts;
                        const r = d.health.rehabWeekly.find((x) => x.id === 'fixture-week');
                        r.actions[0].status = 'dropped';
                        r.updatedAt = ts;
                    }
                    window.data.save({ render: false, sync: false });
                    await window.data.flush();
                    clearTimeout(window.sync.__pushTimer);
                },
                { id, t, sec, drop },
            );
        const state = (p) =>
            p.evaluate(() => {
                const d = window.data.db,
                    q = d.syncMeta?.pendingQueue || [];
                const chip = document.querySelector('#syncStatus');
                return {
                    state: chip.dataset.state,
                    detail: chip.dataset.detail,
                    history: d.history
                        .filter((x) => x.id?.startsWith('fixture-'))
                        .map((x) => [x.id, !!x.deleted])
                        .sort(),
                    rx: d.health.rehabWeekly?.find((x) => x.id === 'fixture-week')?.actions[0]
                        ?.status,
                    pending: q.length,
                    payloads: q.filter((x) => x.payload || x.remotePath).length,
                    held: d.syncMeta?.heldQueue?.length || 0,
                };
            });
        const tap = async (p, op, expect = 'cloud') => {
            if (op !== 'retry')
                await p.evaluate(() => {
                    const e = document.querySelector('#syncStatus');
                    e.dataset.state = 'waiting';
                    e.dataset.detail = '';
                });
            const selector =
                op === 'inspect'
                    ? '#syncLegacyActions button'
                    : op === 'retry'
                      ? '#syncRetryBtn'
                      : 'button[onclick="sync.' + op + '()"]';
            await p.locator(selector).tap();
            try {
                await p.waitForFunction(
                    (op) => {
                        if (window.sync._activeTarget || window.sync._probePath) return false;
                        const el = document.querySelector('#syncStatus');
                        if (op === 'retry')
                            return (window.data.db.syncMeta?.pendingQueue || []).length === 0;
                        return (
                            ['cloud', 'error', 'legacy'].includes(el.dataset.state) &&
                            el.dataset.detail !== ''
                        );
                    },
                    op,
                    { timeout: 16000 },
                );
            } catch (e) {
                note(op, 'timeout', await state(p));
                throw e;
            }
            const out = await state(p);
            if (expect && out.state !== expect)
                throw Error(op + ' expected ' + expect + ' got ' + JSON.stringify(out));
            return out;
        };
        const digest = (p) =>
            p.evaluate(async () => window.sync.sha256(JSON.stringify(window.data.db)));
        const legacyFull = (p) =>
            p.evaluate(async () => {
                await window.sync.fullBackup({ quiet: true });
                clearTimeout(window.sync.__pushTimer);
            });
        // Populate the old space through the actual historical client.
        const legacy = await device(true, 390, 844, nativeName);
        const createBucket = (p) =>
            p.evaluate(
                async () => (await window.sync.s3Req('PUT', '', null, {}, { s3Root: true })).status,
            );
        if (s3) assert.equal(await createBucket(legacy), 200);
        await setup(legacy, strictName);
        if (s3) assert.equal(await createBucket(legacy), 200);
        await seed(legacy, ['fixture-v501'], 'continued');
        await legacyFull(legacy);
        assert.ok(tags.has(root + 'rehab_pro_data.json'));
        // Exercise unmodified service behavior before testing simulated CAS support.
        const native = await device(false, 390, 844, nativeName, true);
        await seed(native, ['fixture-probe-only'], 'continued');
        const nativeAt = events.length;
        const refused = await tap(native, 'push', 'error');
        const raw = events.slice(nativeAt).filter((x) => !x.old);
        assert.ok(
            raw.every((x) => x.key.startsWith(nativeRoot)),
            'native outside target',
        );
        assert.ok(
            raw.filter((x) => x.method === 'PUT').every((x) => isProbe(x.key)),
            'non-probe PUT',
        );
        assert.ok(
            raw.some((x) => x.method === 'PUT' && x.value === 1 && x.status < 300),
            'initial native probe failed',
        );
        assert.ok(
            raw.some((x) => x.method === 'PUT' && x.value === 2 && x.status < 300),
            'native duplicate not reproduced',
        );
        assert.equal(refused.pending, 0);
        note(
            'native conditional creation ignored; blocked before any data',
            summary(raw),
            refused.detail,
        );
        await native.context().close();
        contexts.splice(contexts.indexOf(native.context()), 1);
        // Inspecting legacy data must be non-destructive, including direct API calls.
        const a = await device(false, 820, 1180);
        await a.clock.setFixedTime(new Date(t + 100000));
        await seed(a, ['fixture-A', 'fixture-delete'], 'continued', true);
        const first = await digest(a),
            since = events.length;
        const inspection = await tap(a, 'inspect', 'legacy');
        assert.match(inspection.detail, /可读取/);
        assert.equal(await digest(a), first, 'legacy inspection changed local database');
        await a.evaluate(async () => {
            for (const f of [
                () => window.sync.pushChanges({ quiet: true, rethrow: true }),
                () => window.sync.pullChanges(),
                () => window.sync.fullBackup({ quiet: true }),
                () => window.sync.processRetryQueue(),
                () => window.sync.autoBackup('fixture'),
            ]) {
                try {
                    await f();
                } catch {}
            }
        });
        assert.equal(await digest(a), first, 'legacy sync entry point changed local database');
        const reads = events.slice(since).filter((x) => !x.old);
        assert.ok(
            reads.length > 0 &&
                reads.every((x) => x.method === 'GET' && !x.key.includes('sol-v2/')),
            'legacy not read-only',
        );
        note('legacy inspect and blocked write/pull/queue', summary(reads), inspection.detail);
        await a.locator('#syncSpace').selectOption('isolated-v2');
        assert.equal(
            await a.locator('#syncIsolatedActions').isVisible(),
            false,
            'isolated controls enabled before save',
        );
        await save(a);
        await a.setViewportSize({ width: 1180, height: 820 });
        await a.evaluate(() =>
            localStorage.setItem('rehab_pro_db:legacy-full', '{"fixture":"preserve"}'),
        );
        const strictAt = events.length;
        const pushed = await tap(a, 'push');
        assert.equal(pushed.pending, 0);
        assert.equal(pushed.held, 1, 'legacy retry was not held');
        const probeEvents = events
            .slice(strictAt)
            .filter((e) => isProbe(e.key) && e.method === 'PUT');
        for (const v of [1, 2, 3, 4])
            assert.ok(
                probeEvents.some(
                    (e) =>
                        e.value === v &&
                        ([2, 4].includes(v) ? e.status === 412 : e.status >= 200 && e.status < 300),
                ),
                'probe step ' + v,
            );
        if (!s3)
            assert.ok(
                events
                    .slice(strictAt)
                    .some((e) => e.method === 'MKCOL' && e.key === isolated && e.status === 201),
                'missing nested MKCOL',
            );
        const firstMf = tags.get(manifest);
        assert.ok(firstMf, 'isolated manifest missing');
        const legacyHash = tags.get(root + 'rehab_pro_data.json');
        await edit(legacy, 'fixture-v501-later', 15);
        await legacyFull(legacy);
        assert.notEqual(
            tags.get(root + 'rehab_pro_data.json'),
            legacyHash,
            'legacy mutation did not occur',
        );
        assert.equal(tags.get(manifest), firstMf, 'old client changed isolated manifest');
        const afterLegacy = tags.get(root + 'rehab_pro_data.json');
        // A legacy idle timer can still poll its own manifest; finish its scenario
        // before measuring the new clients' network traffic.
        await legacy.context().close();
        contexts.splice(contexts.indexOf(legacy.context()), 1);
        note(
            'strict handshake, first push and subsequent v501 write isolated',
            summary(probeEvents),
        );

        // An independent second writer has a stale, active copy of both records.
        const b = await device(false, 390, 844, strictName, true);
        await b.clock.setFixedTime(new Date(t + 110000));
        await seed(b, ['fixture-B', 'fixture-delete'], 'continued');
        await edit(a, 'fixture-stop', 20, true);
        await tap(a, 'push');
        await tap(b, 'push');
        const checkCold = async (expected, w, h, round) => {
            const c = await device(false, w, h, strictName, true);
            await seed(c, []);
            const reader = [];
            c.on('request', (request) => {
                const target = new URL(request.url());
                if (target.origin === base && request.method() !== 'OPTIONS')
                    reader.push({ method: request.method(), key: target.pathname });
            });
            const seen = await tap(c, 'pull');
            assert.deepEqual(
                seen.history,
                [
                    ...expected.map((id) => ['fixture-' + id, false]),
                    ['fixture-delete', true],
                ].sort(),
                'cold read lost edits or resurrected a deletion',
            );
            assert.equal(seen.rx, 'dropped', 'stop reverted on cold read');
            assert.ok(
                reader.some((e) => e.key === manifest),
                'cold read skipped the manifest',
            );
            assert.ok(
                reader.every((e) => e.method === 'GET' && e.key.startsWith(isolated)),
                'cold read wrote or fell back to legacy',
            );
            await c.reload({ waitUntil: 'domcontentloaded' });
            await c.waitForFunction(() => window.data?._readyState === 'ready' && window.rehabV7);
            const persisted = await state(c);
            assert.deepEqual(persisted.history, seen.history, 'cold read lost after reload');
            assert.equal(persisted.rx, seen.rx, 'stop lost on reload');
            assert.equal(await c.evaluate(() => window.data.cfg.solSyncSpace), 'isolated-v2');
            note(round, 'cold read and reboot', w + 'x' + h, seen.history.length, seen.rx);
            await c.context().close();
            contexts.splice(contexts.indexOf(c.context()), 1);
        };
        const firstIds = ['A', 'B', 'stop'];
        await checkCold(firstIds, 390, 844, 'same-window');
        const windows = events
            .filter(
                (e) =>
                    e.key.startsWith(isolated + 'incremental/history/') &&
                    e.method === 'PUT' &&
                    e.status < 300,
            )
            .map((e) => Number(e.key.split('/').at(-1).split('.')[0]));
        assert.ok(
            windows.length >= 2 && new Set(windows).size === windows.length,
            'same-window history collision',
        );
        assert.equal(
            new Set(windows.map((ts) => Math.floor(ts / 300000))).size,
            1,
            'not actually within one old window',
        );
        note('same 5-minute history object keys', windows);
        await edit(a, 'fixture-A-race', 30);
        await edit(b, 'fixture-B-race', 31);
        // Hold the first manifest. The rival writer must recompute its failed chunk;
        // releasing the first manifest must then fail its now-stale compare-and-swap.
        const barrier = arm(),
            startRace = events.length;
        const oldManifest = tags.get(manifest);
        const loser = tap(a, 'push', 'error').then(
            (result) => ({ result }),
            (error) => ({ error }),
        );
        let timer;
        try {
            await Promise.race([
                barrier.entered,
                new Promise((_, reject) => {
                    timer = setTimeout(() => reject(Error('manifest hold timeout')), 9000);
                }),
            ]);
            clearTimeout(timer);
            // Both clocks are behind the published watermark, so both use lastTs + 1.
            const collision = await tap(b, 'push', 'error');
            assert.equal(collision.pending, 1);
            assert.equal(collision.payloads, 0);
            const historyRace = events
                .slice(startRace)
                .filter(
                    (e) =>
                        e.key.startsWith(isolated + 'incremental/history/') && e.method === 'PUT',
                );
            assert.equal(historyRace.length, 2);
            assert.equal(historyRace[0].key, historyRace[1].key);
            assert.equal(historyRace[1].status, 412);
            assert.ok(historyRace[0].status < 300);
            assert.equal(tags.get(manifest), oldManifest, 'collision changed visible manifest');
            await b.clock.setFixedTime(new Date(t + 120000));
            await tap(b, 'retry');
            assert.notEqual(tags.get(manifest), oldManifest, 'winner not committed');
            note('same-millisecond chunk rejected then reassembled', summary(historyRace));
        } finally {
            clearTimeout(timer);
            barrier.release();
        }
        const current = tags.get(manifest);
        const raced = await loser;
        if (raced.error) throw raced.error;
        assert.equal(raced.result.pending, 1);
        assert.equal(raced.result.payloads, 0);
        assert.equal(
            events.slice(startRace).filter((e) => e.key === manifest && e.status === 412).length,
            1,
            'not a single CAS failure',
        );
        assert.equal(tags.get(manifest), current, 'loser re-published stale manifest');
        const retryAt = events.length;
        await tap(a, 'retry');
        const retryTrace = events.slice(retryAt).filter((e) => e.key === manifest);
        assert.deepEqual(
            retryTrace.map((e) => e.method),
            ['GET', 'PUT'],
            'retry did not re-read before publishing',
        );
        assert.ok(retryTrace[1].status < 300);
        note(
            '412 single conflict, manual retry freshly assembled',
            summary(events.slice(startRace).filter((e) => e.key === manifest)),
        );
        // Fail the entire retry budget. The manual retry must include the other writer.
        await edit(b, 'fixture-B-network', 40);
        const pre503 = tags.get(manifest),
            first503 = events.length;
        let failure;
        inject503 = true;
        try {
            failure = await tap(b, 'push', 'error');
        } finally {
            inject503 = false;
        }
        assert.equal(failure.pending, 1);
        assert.equal(failure.payloads, 0);
        assert.equal(tags.get(manifest), pre503, '503 changed committed manifest');
        const attempts = events
            .slice(first503)
            .filter((e) => e.key === manifest && e.status === 503).length;
        assert.equal(attempts, 3, 'unexpected 503 retry budget');
        await a.clock.setFixedTime(new Date(t + 140000));
        await edit(a, 'fixture-A-network', 41);
        await tap(a, 'push');
        const retry503 = events.length;
        await tap(b, 'retry');
        assert.deepEqual(
            events
                .slice(retry503)
                .filter((e) => e.key === manifest)
                .map((e) => e.method),
            ['GET', 'PUT'],
            'retry 503 did not rebuild',
        );
        note('503 bounded failure and retry after a competing write', attempts);
        await checkCold(
            [...firstIds, 'A-race', 'B-race', 'B-network', 'A-network'],
            1180,
            820,
            'after retries',
        );
        assert.equal(
            await a.evaluate(() => localStorage.getItem('rehab_pro_db:legacy-full')),
            '{"fixture":"preserve"}',
            'legacy local recovery data lost',
        );
        const scoped = events.slice(strictAt);
        assert.ok(
            scoped.every((e) => (e.old ? !e.key.includes('/sol-v2/') : e.key.startsWith(isolated))),
            'cross-space network request',
        );
        assert.equal(
            tags.get(root + 'rehab_pro_data.json'),
            afterLegacy,
            'legacy snapshot overwritten',
        );
        for (const [name, count] of writes)
            if (name.startsWith(isolated) && name !== manifest && !isProbe(name))
                assert.equal(count, 1, 'immutable object changed: ' + name);
        assert.deepEqual(warnings, []);
        assert.deepEqual(dialogs, []);
        note('PASS', summary(events), 'unexpected dialogs', dialogs, 'warnings', warnings);
    } catch (e) {
        note(
            'FAILED',
            redact(e.stack).slice(0, 1550),
            'warnings',
            warnings.slice(-5),
            'dialogs',
            dialogs.slice(-5),
            'events',
            events.slice(-8),
        );
        process.exitCode = 1;
    } finally {
        await Promise.allSettled(contexts.map((c) => c.close()));
        if (gateway) await close(gateway);
        if (rclone && rclone.exitCode === null && rclone.signalCode === null) {
            const done = once(rclone, 'close');
            rclone.kill();
            await done;
        }
        process.off('exit', onExit);
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
        note(
            'gateway closed',
            !gateway?.listening,
            'rclone exited',
            rclone?.exitCode !== null || rclone?.signalCode !== null,
            'clean',
            !fs.existsSync(dir),
        );
    }
}
try {
    fs.mkdirSync('.tmp', { recursive: true });
    oldOrigin = await app(appFiles);
    solOrigin = await app(solFiles);
    const launch = await launchAuditBrowser(chromium, {
        args: [
            '--host-resolver-rules=EXCLUDE 127.0.0.1,EXCLUDE localhost,MAP * ~NOTFOUND',
            '--no-proxy-server',
        ],
    });
    browser = launch.browser;
    console.log('browser', launch.channel, browser.version());
    for (const mode of modeArg ? [modeArg] : ['webdav', 's3']) {
        await run(mode);
    }
} finally {
    if (browser) await browser.close();
    await Promise.all(servers.map(close));
    console.log(
        'app servers closed',
        servers.every((s) => !s.listening),
    );
}
