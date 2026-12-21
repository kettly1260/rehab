import { isIP } from 'node:net';
import { configureEndpoint, outcomeCode } from './vendor/lib/proxy_fetch.js';
import { searchDdgHtml } from './vendor/lib/engines/ddg.js';
import { searchDdgLite } from './vendor/lib/engines/ddg-lite.js';
import { searchBing } from './vendor/lib/engines/bing.js';
import {
  DDG_HTML_URL, DDG_LITE_URL, BING_URL, setActiveAcceptLanguage
} from './vendor/lib/engines/shared.js';

const engines = new Map([
  ['ddg', [DDG_HTML_URL, searchDdgHtml]],
  ['ddg-lite', [DDG_LITE_URL, searchDdgLite]],
  ['bing', [BING_URL, searchBing]],
]);
const sensitive = /(?:https?:\/\/|data:|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|(?:\d[ +().-]?){9,}|(?:bearer|api[ _-]?key|password|secret|token|\u8eab\u4efd\u8bc1\u53f7|\u624b\u673a\u53f7|\u5bc6\u94a5|\u5bc6\u7801|\u4f4f\u5740|\u59d3\u540d|\u75c5\u5386\u53f7)\s*[:=\uff1a ]|\b(?:sk|ghp|xoxb|xoxp)[-_][A-Za-z0-9_-]{12,}|[A-Za-z0-9_-]{28,})/i;
const secretParameter = /(?:^|[_-])(?:api[_-]?key|key|token|secret|password|session|auth|signature)(?:$|[_-])/i;
function publicUrl(raw) {
  try {
    if (typeof raw !== 'string' || raw.length > 2048) return '';
    const url = new URL(raw), host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
    if (url.protocol !== 'https:' || url.username || url.password || url.port || isIP(host)
        || !host.includes('.') || /\.(?:localhost|local|internal|home|lan|arpa|onion)$/.test(host)
        || [...url.searchParams.keys()].some(key => secretParameter.test(key))) return '';
    url.hash = '';
    return url.href;
  } catch { return ''; }
}
const fail = code => ({ results: [], code });
const text = (s, max) => typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '';

async function main() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 3072) return fail('DSH_INVALID');
    chunks.push(chunk);
  }
  let input;
  try { input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
  catch { return fail('DSH_INVALID'); }
  if (!input || typeof input !== 'object' || Array.isArray(input)
      || Object.keys(input).some(key => !['engine','query','maxResults'].includes(key))
      || !engines.has(input.engine) || typeof input.query !== 'string'
      || /[\u0000-\u001f\u007f{}<>]/.test(input.query)
      || !Number.isInteger(input.maxResults) || input.maxResults < 1 || input.maxResults > 5) return fail('DSH_INVALID');
  const query = input.query.trim().replace(/\s+/g, ' ');
  if (!query.length || query.length > 160 || query.split(/\s+/).length > 16 || sensitive.test(query)) return fail('DSH_INVALID');
  const [endpoint, search] = engines.get(input.engine);
  configureEndpoint(endpoint);
  const chinese = /\p{Script=Han}/u.test(query);
  setActiveAcceptLanguage(chinese ? 'zh-CN,zh;q=0.9,en;q=0.7' : 'en-US,en;q=0.9');
  const controller = new AbortController();
  let timer;
  try {
    const task = search(query, input.maxResults, {
      safeSearch: 'moderate', ...(input.engine === 'ddg' ? { region: chinese ? 'cn-zh' : 'us-en' } : {})
    }, controller.signal).catch(() => null);
    const stop = new Promise(resolve => { timer = setTimeout(() => { controller.abort(); resolve(null); }, 8200); });
    const outcome = await Promise.race([task, stop]);
    if (!outcome) return fail(outcomeCode() || (controller.signal.aborted ? 'DSH_TIMEOUT' : 'DSH_UNAVAILABLE'));
    const results = [];
    const seen = new Set();
    for (const item of Array.isArray(outcome.sources) ? outcome.sources : []) {
      const url = publicUrl(item?.url);
      if (!url || seen.has(url)) continue;
      results.push({ url, title: text(item?.title, 220), snippet: text(item?.snippet, 720) });
      seen.add(url);
      if (results.length >= input.maxResults) break;
    }
    return { results };
  } finally { clearTimeout(timer); }
}

const response = await main().catch(() => fail('DSH_UNAVAILABLE'));
process.stdout.write(JSON.stringify(response) + '\n', () => process.exit(0));
