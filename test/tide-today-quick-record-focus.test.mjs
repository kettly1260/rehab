import assert from 'node:assert/strict';
import test from 'node:test';
import { createQuickRecordController } from '../src/ui/navigation/quick-record.js';

function fixture() {
    const doc = { body: {}, documentElement: { dataset: {} }, addEventListener() {}, removeEventListener() {} };
    let locked = false;
    let id = 0;
    const frames = new Map();
    doc.body['classList'] = { contains: cls => cls === 'v7-secondary-open' && locked };
    const control = (attrs = {}) => {
        const classes = new Set();
        return {
            ownerDocument: doc, tabIndex: 0, isConnected: true, tagName: 'BUTTON', ...attrs,
            classList: {
                add: cls => classes.add(cls),
                remove: cls => classes.delete(cls),
                contains: cls => classes.has(cls),
                toggle: (cls, enabled) => enabled ? classes.add(cls) : classes.delete(cls)
            },
            setAttribute() {},
            getClientRects: () => [{}],
            focus() { doc['activeElement'] = this; }
        };
    };
    const fab = control();
    const first = control();
    const prior = control();
    const trigger = control();
    const sheet = control({ querySelector: () => first });
    let back;
    Object.assign(doc, {
        getElementById: id => ({ quickRecordSheet: sheet, quickRecordFab: fab })[id] || null,
        activeElement: doc.body
    });
    const api = createQuickRecordController({
        host: {
            navStack: { open: (_type, _id, close) => { back = close; }, popType() {} },
            requestAnimationFrame(callback) { frames.set(++id, callback); return id; },
            cancelAnimationFrame(frame) { frames.delete(frame); }
        },
        documentRef: doc
    });
    return {
        api, doc, fab, first, prior, trigger, back: () => back?.(),
        lock(value) { locked = value; },
        nextFrame() {
            const pending = Array.from(frames.values());
            frames.clear();
            pending.forEach(run => run());
        }
    };
}

test('Quick Record returns focus to a valid explicit trigger on Back', () => {
    const { api, doc, first, prior, trigger, back } = fixture();
    prior.focus();
    api.open(/** @type {any} */ (trigger));
    assert.equal(doc['activeElement'], first);
    assert.equal(back(), true);
    assert.equal(doc['activeElement'], trigger);
    api.dispose();
});

test('Quick Record keeps a programmatic caller and falls back to the FAB on an unfocused touch', () => {
    const programmatic = fixture();
    programmatic.prior.focus();
    programmatic.api.open();
    programmatic.api.close();
    assert.equal(programmatic.doc['activeElement'], programmatic.prior);
    programmatic.api.dispose();

    const touch = fixture();
    touch.trigger.isConnected = false;
    touch.api.open(/** @type {any} */ (touch.trigger));
    touch.api.close();
    assert.equal(touch.doc['activeElement'], touch.fab);
    touch.api.dispose();
});

test('Quick Record restores after the modal unlock, but not if focus or page changes', () => {
    for (const change of ['none', 'focus', 'route']) {
        const f = fixture();
        f.api.open(/** @type {any} */ (f.fab));
        f.lock(true);
        f.api.close();
        f.nextFrame();
        assert.notEqual(f.doc['activeElement'], f.fab);
        f.lock(false);
        if (change === 'focus') f.prior.focus();
        if (change === 'route') f.api.updateVisibility('profile');
        f.nextFrame();
        if (change === 'none') assert.equal(f.doc['activeElement'], f.fab);
        else if (change === 'focus') assert.equal(f.doc['activeElement'], f.prior);
        else assert.notEqual(f.doc['activeElement'], f.fab);
        f.api.dispose();
    }
});

test('Quick Record does not restore the old node after another sheet opens', async () => {
    const f = fixture();
    f.api.open(/** @type {any} */ (f.fab));
    await new Promise(resolve => setTimeout(resolve, 170)); // Existing tap debounce.
    f.lock(true);
    f.api.close();
    f.lock(false);
    f.api.open(/** @type {any} */ (f.trigger));
    f.nextFrame();
    assert.equal(f.doc['activeElement'], f.first);
    assert.equal(f.api.isOpen(), true);
    f.api.dispose();
});
