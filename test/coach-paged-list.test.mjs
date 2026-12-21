// @ts-nocheck -- miniature DOM fixture, not the production browser API.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCoachPagedList } from '../src/features/coach/coach-paged-list.js';

class Element {
    constructor(tag) {
        this.tag = tag;
        this.children = [];
        this.style = {};
        this.dataset = {};
        this.attrs = new Map();
        this.parentElement = null;
        this.ownerDocument = doc;
        this.clientTop = 0;
    }
    setAttribute(key, value) { this.attrs.set(key, String(value)); }
    getAttribute(key) { return this.attrs.get(key) ?? null; }
    get isConnected() { return !!(this.connected || this.parentElement?.isConnected); }
    contains(node) { return this === node || this.children.some(child => child.contains(node)); }
    remove() {
        if (!this.parentElement) return;
        const children = this.parentElement.children;
        children.splice(children.indexOf(this), 1);
        this.parentElement = null;
    }
    append(node) { node.remove(); this.children.push(node); node.parentElement = this; }
    prepend(node) { node.remove(); this.children.unshift(node); node.parentElement = this; }
    replaceChildren(...nodes) {
        for (const child of [...this.children]) child.remove();
        nodes.forEach(node => this.append(node));
    }
    replaceWith(node) {
        const parent = this.parentElement;
        const index = parent.children.indexOf(this);
        node.remove(); parent.children[index] = node; node.parentElement = parent; this.parentElement = null;
    }
    get height() { return this.rowHeight ?? this.scrollHeight; }
    get scrollHeight() { return this.children.reduce((total, child) => total + child.height, 0); }
    get scrollTop() { return this.clientHeight ? Math.min(this.offset ?? 0, Math.max(0, this.scrollHeight - this.clientHeight)) : 0; }
    set scrollTop(value) { this.offset = Math.max(0, Math.min(value, this.scrollHeight - this.clientHeight)); }
    getBoundingClientRect() {
        const parent = this.parentElement;
        let top = 0;
        if (parent) {
            top = parent.getBoundingClientRect().top - parent.scrollTop +
                parent.children.slice(0, parent.children.indexOf(this)).reduce((total, child) => total + child.height, 0);
        }
        return { top, bottom: top + (this.clientHeight ?? this.height) };
    }
}
const doc = { createElement: tag => new Element(tag) };
function fixture(options = {}) {
    const viewport = new Element('viewport'), container = new Element('section');
    viewport.connected = true; viewport.clientHeight = 450;
    viewport.append(container);
    const render = [];
    const api = createCoachPagedList({ viewport, container, ...options, renderRow: item => {
        render.push(item.id);
        const node = new Element('row'); node.rowHeight = item.height; return node;
    } });
    return { api, viewport, container, render };
}
const items = (start, end) => Array.from({length: end - start}, (_, i) => ({
    id: 'm' + (start + i), height: 35 + ((start + i) % 7) * 12
}));
const atBottom = viewport => viewport.scrollHeight - viewport.clientHeight === viewport.scrollTop;
const opts = { follow: false };

test('mounts only latest 30 mixed-height rows and search keeps a bounded DOM', () => {
    const { api, viewport, render } = fixture();
    api.setItems(items(0, 5000));
    assert.equal(render.length, 30);
    assert.equal(api.getState().mounted, 30);
    assert.ok(atBottom(viewport));
    assert.equal(api.getMountedNode('m2'), null);
    assert.equal(api.jumpTo('m2'), true);
    assert.equal(api.getMountedNode('m2').getBoundingClientRect().top, 0);
    assert.equal(api.jumpTo('missing'), false);
    for (let i = 0; i < 10; ++i) {
        viewport.scrollTop = viewport.scrollHeight;
        assert.equal(api.loadNewer(), true);
        assert.ok(api.getState().mounted <= 180);
    }
    api.destroy();
    assert.equal(viewport.children[0].children.length, 0);
});

test('older repository pages preserve the same ID anchor and do not duplicate overlap', () => {
    const { api, viewport, container } = fixture();
    api.setItems(items(60, 90));
    viewport.scrollTop = 0;
    const node = api.getMountedNode('m60');
    const topBefore = node.getBoundingClientRect().top;
    assert.equal(api.prepend(items(30, 61)), true);
    assert.equal(node.getBoundingClientRect().top, topBefore);
    assert.equal(api.getState().total, 60);
    assert.equal(api.getState().mounted, 60);
    assert.equal(container.children[0].children[0].style.contentVisibility, 'auto');
    assert.equal(api.prepend(items(0, 30)), true);
    assert.equal(node.getBoundingClientRect().top, topBefore);
    assert.equal(api.prepend(items(0, 30)), false);
});

test('near-bottom append and stream follow; history reading and explicit append do not', () => {
    const { api, viewport, render } = fixture();
    api.setItems(items(0, 30));
    api.append(items(30, 31));
    assert.ok(atBottom(viewport));
    api.update({ id: 'm30', height: 400 });
    assert.ok(atBottom(viewport));
    assert.equal(render.filter(id => id === 'm30').length, 2);
    const before = viewport.scrollTop;
    api.append(items(31, 32), opts);
    assert.equal(viewport.scrollTop, before);
    viewport.scrollTop = 20;
    const reading = viewport.scrollTop;
    api.append(items(32, 33));
    api.update({ id: 'm32', height: 800 });
    assert.equal(viewport.scrollTop, reading);
    const node = api.getMountedNode('m0');
    const top = node.getBoundingClientRect().top;
    api.update({ id: 'm0', height: 400 });
    assert.equal(api.getMountedNode('m0').getBoundingClientRect().top, top);
});

test('stream patch callback preserves mounted row identity and updates one node', () => {
    const patched = [];
    const { api, viewport, render } = fixture({ patchRow(row, next, previous) {
        patched.push([previous.id, next.id]); row.rowHeight = next.height;
    } });
    api.setItems(items(0, 40));
    const row = api.getMountedNode('m39');
    assert.equal(api.update({ id: 'm39', height: 400 }), true);
    assert.equal(api.getMountedNode('m39'), row);
    assert.ok(atBottom(viewport));
    assert.equal(api.update({ id: 'm0', height: 400 }), true);
    assert.strictEqual(api.getMountedNode('m0'), null);
    assert.equal(api.update({ id: 'not-found', height: 10 }), false);
    assert.deepEqual(patched, [['m39', 'm39']]);
    assert.equal(render.length, 30);
});


test('mounted boundary IDs let repository paging reveal an evicted newer page', () => {
    const { api, viewport } = fixture({ maxChunks: 2 });
    api.setItems(items(90, 120));
    for (const i of [60, 30, 0]) {
        viewport.scrollTop = 0;
        assert.equal(api.prepend(items(i, i+30)), true);
    }
    const older = api.getState();
    assert.equal(older.firstId, 'm0');
    assert.equal(older.lastId, 'm59');
    assert.equal(older.hasNewer, true);
    assert.equal(api.getMountedNode('m60'), null);
    viewport.scrollTop = viewport.scrollHeight;
    assert.equal(api.loadNewer(), true);
    assert.equal(api.getState().firstId, 'm30');
    assert.equal(api.getState().lastId, 'm89');
    assert.ok(api.getMountedNode('m60'));
    api.setItems([]);
    assert.equal(api.getState().firstId, null);
    assert.equal(api.getState().lastId, null);
});