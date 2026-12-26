import assert from 'node:assert/strict';
import { selectProfileCategory } from './helpers/tide-profile-nav.mjs';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const origin = 'http://127.0.0.1:38586';
const mime = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
    '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml'
};
const widths = [[390, 844], [820, 1180]];
const section = name => '[data-tide-library="' + name + '"]';

async function setup(browser, width, height) {
    const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true,
        reducedMotion: 'reduce', colorScheme: 'light', serviceWorkers: 'block' });
    const errors = /** @type {string[]} */ ([]);
    await context.route('**/*', async route => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.origin !== origin || req.method() !== 'GET') return route.abort();
        const file = path.resolve(root, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
        if (path.relative(root, file).startsWith('..')) return route.abort();
        try {
            await route.fulfill({ body: await readFile(file), contentType: mime[path.extname(file)] || 'application/octet-stream' });
        } catch { await route.fulfill({ status: 404 }); }
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + '/#/profile', { waitUntil: 'domcontentloaded' });
    await selectProfileCategory(page, 'B');
    await page.locator('[data-profile-entry="actions"]').waitFor();
    await page.waitForFunction(() => window['data']?._readyState === 'ready');
    await page.evaluate(() => {
        const data = window['data'];
        const at = Date.now();
        const action = (id, category, bodyPart, work) => ({ id, name: '同名验证动作', category, bodyPart, libOnly: true,
            tags: ['合成标签'], updatedAt: at, sets: 1, reps: 1, work, phase: 'main' });
        data.db.actions = [action('audit-a', 'training', '腿部', 7), action('audit-b', 'stretch', '上肢', 12)];
        data.db.routines = [{ id: 'audit-routine', name: '合成训练方案', updatedAt: at, created: '2026-12-17',
            actions: [{ ...data.db.actions[0], sourceActionId: 'audit-a' }] }];
        data.db.health.prescriptionActions = [
            { id: 'rx-action-audit-a', name: '同名验证动作', displayName: '同名验证动作', updatedAt: at, linkedActionId: 'audit-a' },
            { id: 'rx-action-audit-b', name: '另一个处方动作', displayName: '另一个处方动作', updatedAt: at }
        ];
        data.renderProfilePage();
    });
    return { context, page, errors };
}

async function reference(context, name) {
    const page = await context.newPage();
    await page.goto(origin + '/docs/rehab-today-tide/profile.html?section=' + name);
    await page.locator('#pfContent .pfCard').first().waitFor();
    return page;
}

async function cardShape(locator) {
    return locator.evaluate(n => {
        const first = n.querySelector('.pfCard');
        if (!first) throw new Error('No Tide card');
        const box = first.getBoundingClientRect();
        const css = getComputedStyle(first);
        return { w: box.width, x: box.x, y: box.top, pad: css.paddingLeft, rad: css.borderTopLeftRadius, overflow: n.scrollWidth - n.clientWidth };
    });
}

test('Resource library uses original Tide card and rows through real Profile actions, routines and equipment', { timeout: 85000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    const evidence = path.join(root, '.tmp/tide-library-visual');
    await mkdir(evidence, { recursive: true });
    try {
        for (const [width, height] of widths) {
            const { context, page, errors } = await setup(browser, width, height);
            try {
                await page.locator('[data-profile-entry="actions"]').tap();
                const actions = page.locator(section('actions'));
                await actions.locator('#pfActRow_audit-a').waitFor();
                assert.equal(await actions.locator('.pfListRow').count(), 2);
                assert.equal(await page.locator('#profileContent,.library-card').count(), 0);
                const actionRef = await reference(context, 'actions');
                await page.bringToFront();
                const a = await cardShape(actions);
                const af = await cardShape(actionRef.locator('#pfContent'));
                assert.deepEqual({ ...a, y: 0, w: Math.round(a.w), x: Math.round(a.x) }, { ...af, y: 0, w: Math.round(af.w),
                    x: Math.round(af.x), overflow: 0 });
                assert.ok(Math.abs(a.y - af.y) < 8, 'action card y: ' + a.y + ' vs ' + af.y);
                const search = actions.locator('#pfActionSearchInp');
                await search.fill('audit-a');
                assert.equal(await actions.locator('.pfListRow').count(), 1);
                await page.evaluate(() => window['data'].renderProfilePage());
                assert.equal(await search.inputValue(), 'audit-a');
                await actions.locator('#pfActRow_audit-a').tap();
                await actions.getByRole('button', { name: '编辑剂量' }).waitFor();
                assert.equal(await actions.locator('#pfActRow_audit-a').getAttribute('aria-expanded'), 'true');
                await actions.locator('#pfActRow_audit-a').tap();
                await search.fill('');
                await search.blur();
                await page.screenshot({ path: path.join(evidence, 'actions-' + width + '-app.png') });
                await actionRef.bringToFront();
                await actionRef.screenshot({ path: path.join(evidence, 'actions-' + width + '-frozen.png') });
                await actionRef.close();
                await page.bringToFront();
                await page.locator('.tide-profile-library-tabs').getByRole('button', { name: '康复处方动作', exact: true }).tap();
                const rx = page.locator(section('prescription-actions'));
                await rx.locator('#pfActRow_rx-action-audit-a').waitFor();
                await rx.getByRole('checkbox', { name: '选择 同名验证动作' }).check();
                await rx.locator('#pfPrescriptionActionSearchInp').fill('另一个处方动作');
                assert.equal(await rx.locator('.pfListRow').count(), 1);
                assert.equal(await rx.locator('[data-prescription-merge-id="rx-action-audit-a"]').isChecked(), true);
                assert.equal(await page.evaluate(() => window['data'].db.health.prescriptionActions.length), 2);
                await page.locator('.tide-profile-library-tabs').getByRole('button', { name: '训练方案', exact: true }).tap();
                const routines = page.locator(section('routines'));
                const routine = routines.locator('[data-routine-id="audit-routine"]');
                await routine.waitFor();
                assert.match(await routine.textContent(), /合成训练方案.*同名验证动作/);
                assert.equal(await routine.locator('.pfLibraryRoutinePreview').count(), 1);
                const routineRef = await reference(context, 'routines');
                const r = await cardShape(routines);
                const rf = await cardShape(routineRef.locator('#pfContent'));
                assert.deepEqual({ ...r, y: 0, w: Math.round(r.w), x: Math.round(r.x) }, { ...rf, y: 0, w: Math.round(rf.w),
                    x: Math.round(rf.x), overflow: 0 });
                assert.ok(Math.abs(r.y - rf.y) < 8, 'routine card y: ' + r.y + ' vs ' + rf.y);
                await routineRef.screenshot({ path: path.join(evidence, 'routines-' + width + '-frozen.png') });
                await routineRef.close();
                await page.bringToFront();
                await page.screenshot({ path: path.join(evidence, 'routines-' + width + '-app.png') });
                await page.locator('.tide-profile-library-tabs').getByRole('button', { name: '器材', exact: true }).tap();
                const gear = page.locator(section('equipment'));
                await gear.locator('#pfCustomEquipInp').fill('合成器材-' + width);
                await gear.locator('#pfCustomEquipAddBtn').tap();
                const chip = gear.getByRole('button', { name: '合成器材-' + width + '（自定义）' });
                await chip.waitFor();
                assert.equal(await chip.getAttribute('aria-pressed'), 'true');
                await chip.tap();
                assert.equal(await chip.getAttribute('aria-pressed'), 'false');
                await gear.locator('#pfPlanPref_stage').selectOption('maintenance');
                assert.equal(await page.evaluate(() => window['data'].ensurePlanPrefs().stage), 'maintenance');
                const gearRef = await reference(context, 'equipment');
                await gearRef.screenshot({ path: path.join(evidence, 'equipment-' + width + '-frozen.png') });
                await gearRef.close();
                await page.bringToFront();
                await page.screenshot({ path: path.join(evidence, 'equipment-' + width + '-app.png') });
                await page.reload();
                await page.locator('.tide-profile-library-tabs').getByRole('button', { name: '器材', exact: true }).tap();
                assert.equal(await gear.locator('#pfPlanPref_stage').inputValue(), 'maintenance');
                await chip.waitFor();
                assert.equal(await chip.getAttribute('aria-pressed'), 'false');
                assert.deepEqual(errors, []);
            } finally { await context.close(); }
        }
    } finally { await browser.close(); }
});

test('Profile library browsing keeps business DB and sync untouched and remembers tab after reload', { timeout: 60000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        for (const [width,height] of widths) {
            const {context,page,errors}=await setup(browser,width,height);
            try {
                const baseline=await page.evaluate(async()=>{
                    const data=window['data'];
                    await data.flush();
                    const audit={save:0,push:0};
                    window['__libraryBrowseAudit']=audit;
                    const save=data.save;
                    data.save=function(...args){audit.save++;return save.apply(this,args);};
                    if(window.sync?.scheduleAutoPush){
                        const push=window.sync.scheduleAutoPush;
                        window.sync.scheduleAutoPush=function(...args){audit.push++;return push.apply(this,args);};
                    }
                    return {lastModified:data.db.lastModified,view:data.db.libraryView,tag:data.db.libraryFilterTag,search:data.db.prescriptionActionSearch};
                });
                await page.locator('[data-profile-entry="actions"]').tap();
                const actions=page.locator(section('actions'));
                await actions.locator('#pfActRow_audit-a').waitFor();
                await actions.locator('#pfActionSearchInp').fill('audit-a');
                assert.equal(await actions.locator('.pfListRow').count(),1);
                await page.locator('.tide-profile-library-tabs').getByRole('button',{name:'康复处方动作',exact:true}).tap();
                const rx=page.locator(section('prescription-actions'));
                await rx.locator('#pfActRow_rx-action-audit-a').waitFor();
                await rx.locator('#pfPrescriptionActionSearchInp').fill('另一个处方动作');
                assert.equal(await rx.locator('.pfListRow').count(),1);
                await page.locator('.tide-profile-library-tabs').getByRole('button',{name:'训练方案',exact:true}).tap();
                await page.locator(section('routines')).waitFor();
                await page.waitForTimeout(400);
                assert.deepEqual(await page.evaluate(()=>{
                    const {db}=window['data'];
                    return {lastModified:db.lastModified,view:db.libraryView,tag:db.libraryFilterTag,search:db.prescriptionActionSearch};
                }),baseline);
                assert.deepEqual(await page.evaluate(()=>window['__libraryBrowseAudit']),{save:0,push:0});
                assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('rehab.ui.library.v1.libraryView')||'{}').value),'routines');
                await page.reload();
                await page.locator(section('routines')).waitFor();
                assert.equal(await page.evaluate(()=>window['data'].getLibraryPreference('libraryView')),'routines');
                assert.deepEqual(errors,[]);
            } finally {await context.close();}
        }
    } finally {await browser.close();}
});

test('Existing restore-generation storage event invalidates old local preferences and fences stale writes', { timeout: 30000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        const { context, page, errors } = await setup(browser, 390, 844);
        try {
            const prior=await page.evaluate(()=>{
                const d=window['data'];d.setLibraryView('routines');
                return {legacy:d.db.libraryView,stamp:d.db.lastModified,
                    stored:localStorage.getItem('rehab.ui.library.v1.libraryView')};
            });
            assert.equal(JSON.parse(prior.stored||'{}').value,'routines');
            // Use a second same-origin page to emulate only the existing generation
            // marker publication. The real app storage listener must fence this page.
            const publisher=await reference(context,'actions');
            const generation='synthetic-confirmed-restore-generation';
            await publisher.evaluate(g=>localStorage.setItem('rehab:local-restore-generation',g),generation);
            await page.waitForFunction(()=>window['data']._dbWriteBlocked===true);
            const observed=await page.evaluate(()=>{
                const d=window['data'], fallback=d.getLibraryPreference('libraryView');
                d.rememberLibraryPreference('libraryView','prescriptionActions');
                return {fallback,stamp:d.db.lastModified,legacy:d.db.libraryView,
                    stored:localStorage.getItem('rehab.ui.library.v1.libraryView'),
                    generation:localStorage.getItem('rehab:local-restore-generation')};
            });
            assert.equal(observed.generation,generation);
            assert.equal(observed.fallback,prior.legacy);
            assert.notEqual(observed.fallback,'routines');
            assert.equal(observed.legacy,prior.legacy);
            assert.equal(observed.stamp,prior.stamp);
            assert.equal(observed.stored,prior.stored);
            assert.deepEqual(errors,[]);
            await publisher.close();
        } finally { await context.close(); }
    } finally { await browser.close(); }
});
