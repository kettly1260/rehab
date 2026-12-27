import * as fieldPolicy from '../storage/sync-field-policy-pure.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const createOnly = { 'If-None-Match': '*' };
const adapters = readFileSync(new URL('../sync-adapters.js', import.meta.url), 'utf8');
const client = readFileSync(new URL('../sync.js', import.meta.url), 'utf8');
function setup(statuses = [], mode = 'webdav') {
    const calls = [];
    /** @type {{mode: string, solSyncSpace?: string, dav: Record<string, string>, s3: Record<string, string>}} */
    const cfg = {
        mode, solSyncSpace: 'isolated-v2',
        dav: { url: 'https://dav.invalid/home/', path: '/chosen/old.json', user: 'a', pass: '合成' },
        s3: { endpoint: 'https://s3.invalid', region: 'us-east-1', bucket: 'sample', key: 'EXAMPLE', secret: 'synthetic' }
    };
    const window = { syncPure: { ...fieldPolicy } };
    const sandbox = vm.createContext({
        window, data: { cfg }, TextEncoder, Uint8Array, ArrayBuffer, URL, btoa, crypto: webcrypto,
        fetch: async (url, opts) => {
            calls.push({ url, ...opts });
            return new Response('', { status: statuses.shift() ?? 200, headers: { ETag: '"new"' } });
        }
    });
    vm.runInContext(adapters, sandbox);
    vm.runInContext(client + '\nthis.client = sync;', sandbox);
    return { cfg, calls, a: window.syncAdapters, sync: sandbox.client };
}

test('No old-space mutation even via low-level requests and blobs; legacy read URLs stay intact', async () => {
    const { a, cfg, calls, sync } = setup();
    delete cfg.solSyncSpace;
    for (const method of ['PUT', 'DELETE', 'MKCOL', 'MOVE', 'POST', 'put']) {
        await assert.rejects(a.davReq(method, 'x'), /仅供读取/);
        await assert.rejects(a.s3Req(sync, method, 'x'), /仅供读取/);
    }
    await assert.rejects(a.webdavPutBlob('z/x', new Blob()), /仅供读取/);
    await assert.rejects(a.s3PutBlob(sync, 'x', new Blob()), /仅供读取/);
    assert.equal(calls.length, 0);
    await a.davReq('GET', '/x');
    cfg.mode = 's3';
    await a.s3Req(sync, 'GET', '/x');
    await a.s3Req(sync, 'GET', '/x', null, {}, { s3Root: true });
    assert.deepEqual(calls.map(c => c.url), [
        'https://dav.invalid/home/chosen/x', 'https://s3.invalid/sample/rehab/x', 'https://s3.invalid/sample/x'
    ]);
});

test('WebDAV 409 provisions only Sol descendants then repeats the exact conditional PUT once', async () => {
    const { cfg, calls, a } = setup([409, 405, 201, 201, 412]);
    const result = a.davReq('PUT', '/inc/history/z.json', '{}', { 'If-None-Match': '*' });
    cfg.dav = { url: 'https://other.invalid/', user: 'new', pass: 'other' };
    delete cfg.solSyncSpace;
    assert.equal((await result).status, 412);
    const base = 'https://dav.invalid/home/chosen/sol-v2/';
    assert.deepEqual(calls.map(c => [c.method, c.url]), [
        ['PUT', base + 'inc/history/z.json'], ['MKCOL', base], ['MKCOL', base + 'inc/'],
        ['MKCOL', base + 'inc/history/'], ['PUT', base + 'inc/history/z.json']
    ]);
    assert.deepEqual(calls[4], calls[0]);
    assert.equal(calls[4].headers['If-None-Match'], '*');
    assert.ok(calls.every(c => c.redirect === 'error' && c.headers.Authorization === calls[0].headers.Authorization));
    assert.ok(calls.slice(1, 4).every(c => !c.body && !c.headers['If-None-Match']));
});

test('WebDAV neither creates the configured root nor bypasses denied/conditional writes', async () => {
    for (const status of [401, 403, 409, 500]) {
        const { calls, a } = setup([409, status]);
        await assert.rejects(a.davReq('PUT', 'inc/x', '{}', createOnly), new RegExp('MKCOL ' + status));
        assert.equal(calls.length, 2);
        assert.equal(calls[1].url, 'https://dav.invalid/home/chosen/sol-v2/');
    }
    const { calls, a } = setup([412, 403, 409, 201, 409]);
    for (const expected of [412, 403, 409]) {
        assert.equal((await a.davReq('PUT', 'x', 'payload', { 'If-Match': '"old"' })).status, expected);
    }
    assert.equal(calls.length, 5);
    assert.equal(calls[4].headers['If-Match'], '"old"');
});

test('Isolated writes reject traversal, bucket or legacy key fallback and direct MKCOL', async () => {
    const { calls, a, sync } = setup([], 's3');
    for (const key of ['', '../x', './bad', '%2e%2e/x', 'a\\..\\x', 'a//b', 'a/../b', '..\t/x', 'x?q', 'x#y']) {
        await assert.rejects(a.davReq('PUT', key, '{}', createOnly));
        await assert.rejects(a.s3Req(sync, 'PUT', key, '{}', createOnly));
    }
    for (const key of ['', 'manifest.json', 'rehab/sol-v2/y']) {
        await assert.rejects(a.s3Req(sync, 'PUT', key, '{}', createOnly, { s3Root: true }));
    }
    await assert.rejects(a.s3Req({ ...sync, s3ObjectKey: () => 'rehab/y' }, 'PUT', 'y', '{}', createOnly));
    await assert.rejects(a.davReq('MKCOL', 'y'));
    assert.equal(calls.length, 0);
});

test('Both S3 conditional headers participate in the SigV4 signature and preserve 412', async () => {
    const { a, calls, sync } = setup([412, 412], 's3');
    for (const [name, value] of [['If-None-Match', '*'], ['If-Match', '"old"']]) {
        assert.equal((await a.s3Req(sync, 'PUT', 'manifest.json', '{}', { [name]: value })).status, 412);
        const call = calls.at(-1);
        assert.equal(call.url, 'https://s3.invalid/sample/rehab/sol-v2/manifest.json');
        assert.equal(call.headers[name], value);
        assert.ok(call.headers.Authorization.includes('SignedHeaders=host;' + name.toLowerCase() + ';x-amz-content-sha256;x-amz-date, Signature='));
        assert.equal(call.redirect, 'error');
    }
});

test('Blob requests share isolation and stay on the original target despite a config switch', async () => {
    const blob = new Blob(['payload']);
    const dav = setup([409, 201, 201, 201]);
    assert.equal(await dav.a.webdavPutBlob('backup/x.gz', blob, 'application/gzip'), '"new"');
    assert.equal(dav.calls[3].url, 'https://dav.invalid/home/chosen/sol-v2/backup/x.gz');
    assert.equal(dav.calls[3].body, blob);
    assert.equal(dav.calls[3].headers['If-None-Match'], '*');
    assert.equal(dav.calls[3].headers['Content-Type'], 'application/gzip');
    const { cfg, a, calls, sync } = setup([], 's3');
    const pending = a.s3PutBlob(sync, 'backup/x.gz', blob, 'application/gzip');
    cfg.s3 = { endpoint: 'https://other.invalid' };
    delete cfg.solSyncSpace;
    assert.equal((await pending).status, 200);
    assert.equal(calls[0].url, 'https://s3.invalid/sample/rehab/sol-v2/backup/x.gz');
    assert.equal(calls[0].headers['Content-Type'], 'application/gzip');
    assert.equal(calls[0].headers['If-None-Match'], '*');
    assert.ok(calls[0].headers.Authorization.includes('host;if-none-match;'));
    assert.equal(calls[0].headers['x-amz-content-sha256'], createHash('sha256').update('payload').digest('hex'));
    assert.equal(new TextDecoder().decode(calls[0].body), 'payload');
});

test('Both protocols reject naked, ambiguous or non-strong conditional PUTs before any request', async () => {
    const { calls, a, sync } = setup([], 's3');
    for (const headers of [
        {}, { 'If-Match': '*' }, { 'If-Match': 'W/"weak"' }, { 'If-None-Match': '"other"' },
        { 'If-Match': '"one", "two"' }, { ...createOnly, 'If-Match': '"old"' }, { ...createOnly, 'if-none-match': '*' }
    ]) {
        await assert.rejects(a.davReq('PUT', 'x', '{}', headers), /条件写/);
        await assert.rejects(a.s3Req(sync, 'PUT', 'x', '{}', headers), /条件写/);
    }
    assert.equal(calls.length, 0);
});
