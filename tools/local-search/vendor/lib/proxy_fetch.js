/*
 * Rehab's hardened substitute for dsh-free-search's proxy transport.
 * Provider modules and parser stay byte-identical to the pinned upstream.
 * One anonymous request per invocation, fixed origin/path, no proxy/redirect/retry on the wire.
 */
const endpoints = new Set([
  'https://html.duckduckgo.com/html/',
  'https://lite.duckduckgo.com/lite/',
  'https://www.bing.com/search',
]);
const maxBytes = 2 * 1024 * 1024;
let exactEndpoint = '';
let madeRequest = false;
let resultCode = '';

export function configureEndpoint(endpoint) {
  if (exactEndpoint || !endpoints.has(endpoint)) throw new TypeError('endpoint disabled');
  exactEndpoint = endpoint;
}
export function outcomeCode() { return resultCode; }
const fail = (status, code) => {
  if (!resultCode) resultCode = code;
  return { ok: false, status, text: async () => '' };
};
export async function proxyFetch(input, init = {}) {
  let url;
  try { url = new URL(input); } catch { return fail(400, 'DSH_INVALID'); }
  if (url.origin + url.pathname !== exactEndpoint || url.username || url.password || url.hash) {
    return fail(400, 'DSH_INVALID');
  }
  if (madeRequest) return fail(503, resultCode || 'DSH_UNAVAILABLE');
  madeRequest = true;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5800);
  const cancel = () => controller.abort();
  init.signal?.addEventListener('abort', cancel, { once: true });
  if (init.signal?.aborted) controller.abort();
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'text/html',
        'User-Agent': 'RehabSearch/1.0 (user-initiated public web lookup)',
        'Accept-Language': init.headers?.['accept-language'] || 'en',
      },
      redirect: 'error',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });
    if (!response.ok || response.status !== 200) {
      await response.body?.cancel().catch(() => {});
      if ([202, 429].includes(response.status)) return fail(429, 'DSH_RATE_LIMITED');
      return fail(response.status, 'DSH_UNAVAILABLE');
    }
    if (!/text\/html|application\/xhtml\+xml/i.test(response.headers.get('content-type') || '')
        || Number(response.headers.get('content-length') || 0) > maxBytes) {
      await response.body?.cancel().catch(() => {});
      return fail(502, 'DSH_UNAVAILABLE');
    }
    const reader = response.body?.getReader();
    if (!reader) return fail(502, 'DSH_UNAVAILABLE');
    const decoder = new TextDecoder();
    let html = '', size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => {});
        return fail(502, 'DSH_UNAVAILABLE');
      }
      html += decoder.decode(value, { stream: true });
    }
    html += decoder.decode();
    if (/captcha|unusual traffic|robot check|anomaly/i.test(html.slice(0, 4000))) {
      return fail(429, 'DSH_RATE_LIMITED');
    }
    return { ok: true, status: 200, text: async () => html };
  } catch {
    return fail(controller.signal.aborted ? 504 : 502,
      controller.signal.aborted ? 'DSH_TIMEOUT' : 'DSH_UNAVAILABLE');
  } finally {
    init.signal?.removeEventListener('abort', cancel);
    clearTimeout(timer);
  }
}
