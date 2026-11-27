import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function loadDataUiState(navStack) {
    const code = readFileSync(new URL('../data-ui-state.js', import.meta.url), 'utf8');
    const sandbox = { window: { navStack }, console };
    vm.runInNewContext(code, sandbox);
    return sandbox.window.dataUiState;
}

test('routine subpages push one back-stack level and close to home', () => {
    const calls = [];
    const navStack = {
        open(type, id, close) {
            calls.push(['open', type, id]);
            this.entry = { type, id, close };
        },
        popType(type) {
            calls.push(['popType', type]);
        }
    };
    const api = loadDataUiState(navStack);
    const data = {
        ...api,
        routineView: 'home',
        renderRoutinesCount: 0,
        captureAdviceDraft() {},
        renderRoutines() { this.renderRoutinesCount += 1; }
    };

    data.setRoutineView('library');
    assert.equal(data.routineView, 'library');
    assert.deepEqual(calls[0], ['open', 'subtab', 'routine']);

    assert.equal(navStack.entry.close(), true);
    assert.equal(data.routineView, 'home');
    assert.equal(data.renderRoutinesCount, 2);
    assert.deepEqual(calls, [['open', 'subtab', 'routine']]);

    data.setRoutineView('home');
    assert.deepEqual(calls[1], ['popType', 'subtab']);
});

test('backToProfileHome and backToRecordsOverview close active subtab via navStack.close', () => {
    const calls = [];
    const entries = new Map();
    const navStack = {
        open(type, id, close) {
            calls.push(['open', type, id]);
            entries.set(`${type}:${id}`, close);
        },
        popType(type) {
            calls.push(['popType', type]);
        },
        find(type, id) {
            return entries.has(`${type}:${id}`) ? 2 : -1;
        },
        close(type, id) {
            calls.push(['close', type, id]);
            const fn = entries.get(`${type}:${id}`);
            entries.delete(`${type}:${id}`);
            return fn ? fn() : false;
        }
    };
    const api = loadDataUiState(navStack);
    const data = {
        ...api,
        routineView: 'ai',
        healthView: 'overview',
        renderCount: 0,
        captureAdviceDraft() {},
        ensureHealthViewCss() {},
        updateHealthTabActive() {},
        syncHealthSwipeActive() {},
        renderRecordsPage() { this.renderCount += 1; },
        renderHistory() { this.renderCount += 1; },
        renderRoutines() { this.renderCount += 1; }
    };

    data.setRoutineView('ai');
    data.backToProfileHome();
    assert.equal(data.routineView, 'home');
    assert.ok(calls.some((c) => c[0] === 'close' && c[1] === 'subtab' && c[2] === 'routine'));

    calls.length = 0;
    for (const view of ['diet', 'weight', 'training', 'calendar']) {
        data.scrollToHealthView(view);
        assert.equal(data.healthView, view);
        assert.deepEqual(calls.at(-1), ['open', 'subtab', 'health']);
    }

    data.backToRecordsOverview();
    assert.equal(data.healthView, 'overview');
    assert.ok(calls.some((c) => c[0] === 'close' && c[1] === 'subtab' && c[2] === 'health'));
});
