import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

test('diet photo browser assets are wired for offline use', async () => {
    const [html, sw, form, heicBundle] = await Promise.all([
        readFile(new URL('../index.html', import.meta.url), 'utf8'),
        readFile(new URL('../sw.js', import.meta.url), 'utf8'),
        readFile(new URL('../src/features/records/tide-diet-form.js', import.meta.url), 'utf8'),
        readFile(new URL('../assets/heic2any.min.js', import.meta.url), 'utf8')
    ]);

    assert.match(html, /ai-vision-pure/);
    const precacheAssets = sw.match(/const ASSETS = \[([\s\S]*?)\];/)?.[1] || '';
    assert.doesNotMatch(precacheAssets, /assets\/heic2any\.min\.js/);
    // First offline Coach needs the shared vision runtime; the remote model catalog
    // and optional HEIC converter remain lazy.
    assert.match(precacheAssets, /['"]ai-vision-pure\.mjs\?v=\d+['"]/);
    assert.doesNotMatch(precacheAssets, /assets\/vision-models\.json/);
    assert.match(sw, /RUNTIME_CACHE_FIRST_ASSETS[\s\S]*assets\/heic2any\.min\.js/);
    assert.match(sw, /fetchRuntimeCacheFirst/);
    assert.match(form, /image\/jpeg,image\/png,image\/webp,image\/heic,image\/heif/);
    assert.match(heicBundle, /heic2any/);
});

test('diet photo button remains clickable when support checks fail', async () => {
    const healthDiet = await readFile(new URL('../health-diet.js', import.meta.url), 'utf8');
    const form = await readFile(new URL('../src/features/records/tide-diet-form.js', import.meta.url), 'utf8');

    assert.match(form, /photo\.id = 'dietPhotoButton';\s*photo\.title/);
    assert.doesNotMatch(form, /photo\.disabled\s*=/);
    assert.match(healthDiet, /triggerDietPhoto\(\) \{[\s\S]*?input\.click\?\.\(\)/);
    assert.match(healthDiet, /getDietPhotoSupportInfo\(routeOverride\)/);
});

test('diet photo file picker is bound with event listeners and fallback statuses', async () => {
    const healthDiet = await readFile(new URL('../health-diet.js', import.meta.url), 'utf8');

    assert.doesNotMatch(healthDiet, /onchange="data\.handleDietPhoto/);
    assert.doesNotMatch(healthDiet, /addEventListener\('cancel'/);
    assert.doesNotMatch(healthDiet, /capture="environment"/);
    assert.match(healthDiet, /bindDietPhotoControls\(\)/);
    assert.match(healthDiet, /addEventListener\('change'/);
    assert.match(healthDiet, /addEventListener\('change',[\s\S]*?this\.selectDietPhotoDraft\(input\.files/);
    assert.doesNotMatch(healthDiet, /addEventListener\('change',[^\n]*this\.handleDietPhoto/);
    assert.match(healthDiet, /setDietPhotoStatus\('empty', '没有收到照片，请重新选择'\)/);
});

test('diet photo file input accepts images without forcing camera capture', async () => {
    const form = await readFile(new URL('../src/features/records/tide-diet-form.js', import.meta.url), 'utf8');

    assert.match(form, /upload\.accept = 'image\/jpeg,image\/png,image\/webp,image\/heic,image\/heif,\.heic,\.heif'/);
    assert.doesNotMatch(form, /capture\s*=/);
    assert.match(form, /添加图片/);
});

test('diet composer owns one explicit recognition action and dynamic active task picker', async () => {
    const [form, healthDiet] = await Promise.all([
        readFile(new URL('../src/features/records/tide-diet-form.js', import.meta.url), 'utf8'),
        readFile(new URL('../health-diet.js', import.meta.url), 'utf8')
    ]);
    assert.match(form, /picker\.dataset\.aiTaskPicker = 'food\.text'/);
    assert.match(form, /data\.submitDietAiDraft\?\.\(\)/);
    assert.match(healthDiet, /const task = file \? 'food\.vision' : 'food\.text'/);
    assert.match(healthDiet, /this\.handleDietPhoto\(this\._dietPhotoDraft, \{ supplement: text \}\)/);
});
