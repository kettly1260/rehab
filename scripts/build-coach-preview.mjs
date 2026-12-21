import { mkdir, mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareWebRelease } from './prepare-web-release.mjs';
import { startCoachPreview } from './serve-coach-preview.mjs';

// Local QA only. Never writes the formal publish directory or the production version.
const root = fileURLToPath(new URL('..', import.meta.url));
const parent = path.join(root, '.tmp');
await mkdir(parent, { recursive: true });
const stage = await mkdtemp(path.join(parent, 'coach-preview-'));
const packed = path.join(stage, 'app');
const count = await prepareWebRelease(root, packed);
console.log(JSON.stringify({ packed, count }));
if (!process.argv.includes('--build-only')) {
    const preview = await startCoachPreview(packed);
    console.log(preview.url('ai-coach'));
}
