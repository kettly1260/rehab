import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { prepareWebRelease, testOnlyFiles } from '../scripts/prepare-web-release.mjs';

const root = fileURLToPath(new URL('..',import.meta.url));
test('web artifact omits retired assets and retains canonical runtime assets',async t=>{
    const dir=await mkdtemp(path.join(os.tmpdir(),'rehab-web-artifact-'));
    t.after(()=>rm(dir,{recursive:true,force:true}));
    const out=path.join(dir,'public');
    const count=await prepareWebRelease(root,out);
    assert.ok(count>300);
    for (const id of [...testOnlyFiles,'styles.css','css/vars.css','lib/virtual-core.iife.js','tools/local-search/rehab_local_search.py']) {
        assert.equal(existsSync(path.join(out,id)),false,id);
    }
    for (const id of ['lib/virtual-core.umd.js','advice-search.worker.js','lib/flexsearch.light.js','css-src/68-tide-appearance.css','src/features/coach/tide-reasoning.js','assets/model-icons/lobe-1.107.0/gemini.svg']) {
        assert.deepEqual(await readFile(path.join(out,id)),await readFile(path.join(root,id)),id);
    }
    await assert.rejects(prepareWebRelease(root,out),/new directory/);
});