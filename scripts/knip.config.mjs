import { existsSync, readFileSync } from 'node:fs';
import { collectKnipBrowserEntries } from './collect-knip-browser-entries.mjs';

const rootFile = (name) => new URL('../' + name, import.meta.url);
const browserEntries = collectKnipBrowserEntries(
    readFileSync(rootFile('./index.html'), 'utf8'),
    readFileSync(rootFile('./sw.js'), 'utf8'),
    (name) => existsSync(rootFile('./' + name)),
    { readScript: (name) => /^(?:lib|assets)\//.test(name) ? undefined : readFileSync(rootFile('./' + name), 'utf8') }
).filter((name) => !/^(?:lib|assets)\//.test(name));

export default {
    entry: [
        // advice-search.worker.js is constructed via an option in advice-virtual-list.js.
        ...new Set(['sw.js', 'advice-search.worker.js', ...browserEntries].map((name) => name + '!')),
        'test/**/*.test.{js,mjs,cjs,ts,mts,cts}'
    ],
    project: [
        '*.{js,mjs,cjs,ts,mts,cts}!',
        '{src,storage}/**/*.{js,mjs,cjs,ts,mts,cts}!',
        '{scripts,test}/**/*.{js,mjs,cjs,ts,mts,cts}'
    ]
    // Knip's default exclusion of entry exports protects HTML/window contracts.
};
