import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorkingRevision, assertWorkingRevision, revisionState } from '../storage/working-revision.js';

function fixture() {
    const entries = new Map(), notices = [], events = [];
    const ls = {
        get length() { return entries.size; }, key(i) { return [...entries.keys()][i] ?? null; },
        getItem(key) { return entries.get(key) ?? null; }, removeItem(key) { entries.delete(key); }, setItem(key, value) { entries.set(key, value); }, clear() { entries.clear(); }
    };
    const host = { toast: { show: (...args) => notices.push(args) }, errorBus: { event: (...args) => events.push(args) } };
    const create = () => createWorkingRevision('db', host, ls, (key, value) => { entries.set(key, value); return true; });
    const slots = () => [...entries].filter(([key]) => key.startsWith('db:emergency-v2:')).map(([key, value]) => [key, JSON.parse(value)]);
    let stamp = null, durable = { lastModified: 1, goal: 70 };
    const commit = meta => async ({ expectedRevision, nextRevision }) => {
        assertWorkingRevision(expectedRevision, stamp, durable);
        stamp = nextRevision; durable = meta;
    };
    const bind = () => { const manager = create(); manager.setTrusted(stamp, durable); return manager; };
    return { host, entries, notices, events, create, slots, commit, bind, get stamp() { return stamp; }, get durable() { return durable; } };
}
const generation = 'rehab_pro_storage';

test('working stamp and independent emergency slots reject stale snapshots without overwriting peers or compatibility copy', async () => {
    const h = fixture(), a = h.bind(), b = h.bind();
    const x = { lastModified: 2, goal: 71 }, stale = { lastModified: 3, goal: 72 };
    a.writePending(x, generation);
    b.writePending(stale, generation);
    assert.equal(h.slots().length, 2);
    await a.commit(x, generation, h.commit(x));
    const [slot] = h.slots();
    assert.deepEqual(slot[1].meta, stale);
    assert.deepEqual(JSON.parse(h.entries.get('db')), x);
    await assert.rejects(b.commit(stale, generation, h.commit(stale)), { code: 'STALE_WORKING_SNAPSHOT' });
    assert.equal(b.blocked, true);
    assert.equal(b.writePending({ lastModified: 4 }, generation), false);
    assert.deepEqual(h.slots(), [slot]);
    assert.equal(await h.bind().candidates(generation,h.durable), null);
    assert.deepEqual(h.durable, x);
    assert.match(h.notices.at(-1)[0], /草稿仍在/);
});

test('compatible crash mirror recovers only matching base and concurrent compatible slots never choose a winner', async () => {
    const h = fixture(), a = h.bind();
    const x = { lastModified: 2, goal: 71 };
    a.writePending(x, generation);
    assert.equal(await h.bind().candidates(generation,h.durable), false);
    assert.equal(h.slots().length, 1);
    Object.assign(h.host, { confirm: () => true });
    const chosen=await h.bind().candidates(generation,h.durable);assert.ok(chosen&&typeof chosen==='object'&&'meta' in chosen);assert.deepEqual(chosen.meta,x);
    Object.assign(h.host, { confirm: () => false });
    const b = h.bind();
    b.writePending({ lastModified: 3, goal: 72 }, generation);
    const c = h.bind();
    assert.equal(await c.candidates(generation,h.durable), false);
    assert.equal(c.blocked, true);
    assert.equal(h.slots().length, 2);
    assert.equal(await h.bind().candidates('another-generation',h.durable), null);
    assert.equal(h.events.at(-1)[1], 'emergency-conflict');
    Object.assign(h.host, { confirm: () => true });
    const accepted = h.bind();
    assert.equal(await accepted.candidates(generation,h.durable), false);
    assert.equal(accepted.blocked, false);
    assert.equal(h.slots().length, 2);
});

test('newer same-writer draft arriving during a commit keeps its slot and recognizes its own committed parent', async () => {
    const h = fixture(), a = h.bind();
    let release = () => {};
    const started = new Promise(resolve => { release = () => resolve(undefined); });
    const one = { lastModified: 2, goal: 71 }, two = { lastModified: 3, goal: 72 };
    const saving = a.commit(one, generation, async options => { await started; await h.commit(one)(options); });
    a.writePending(two, generation);
    assert.equal(h.slots().length, 1);
    release();
    await saving;
    Object.assign(h.host, { confirm: () => true });
    const chosen=await h.bind().candidates(generation,h.durable);assert.ok(chosen&&typeof chosen==='object'&&'meta' in chosen);assert.deepEqual(chosen.meta,two);
    await a.commit(two, generation, h.commit(two));
    assert.equal(h.slots().length, 0);
    assert.deepEqual(h.durable, two);
    assert.deepEqual(JSON.parse(h.entries.get('db')), two);
});

test('legacy timestamp and committed token are checked independently; no mutable db timestamp can rebase a stale writer', () => {
    const expected = revisionState('token-a', { lastModified: 5 });
    assertWorkingRevision(expected, 'token-a', { lastModified: 5 });
    assert.throws(() => assertWorkingRevision(expected, 'token-b', { lastModified: 5 }), { code: 'STALE_WORKING_SNAPSHOT' });
    assert.throws(() => assertWorkingRevision(expected, 'token-a', { lastModified: 6 }), { code: 'STALE_WORKING_SNAPSHOT' });
    assert.throws(() => assertWorkingRevision(revisionState(null,{lastModified:5}), null, {lastModified:6}), { code: 'STALE_WORKING_SNAPSHOT' });
});
