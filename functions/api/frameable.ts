import { json, type Env } from '../../server/lib';

/**
 * GET /api/frameable?url=https://...  -> { frameable: true | false | null, reason }
 *
 * Tells the player whether a website slide can be shown in an iframe. Sites that send
 * X-Frame-Options (DENY / SAMEORIGIN) or a CSP frame-ancestors list without this origin render as a
 * browser error page inside the frame ("Can't open this page"), and a cross-origin page gives the
 * player no way to see that. In 'auto' website mode the player shows the screenshot instead.
 * null = could not check (network error, timeout): the player keeps the iframe.
 * Answers are cached at the edge for 6 hours.
 */
const TTL_S = 6 * 3600;

function verdict(headers: Headers, selfOrigin: string): { frameable: boolean; reason: string } {
  const xfo = (headers.get('x-frame-options') || '').trim().toLowerCase();
  if (xfo === 'deny' || xfo === 'sameorigin' || xfo.startsWith('allow-from')) return { frameable: false, reason: `x-frame-options: ${xfo}` };
  const csp = headers.get('content-security-policy') || '';
  const fa = csp
    .split(';')
    .map((p) => p.trim())
    .find((p) => p.toLowerCase().startsWith('frame-ancestors'));
  if (fa) {
    const sources = fa.split(/\s+/).slice(1);
    const self = new URL(selfOrigin);
    const ok = sources.some((s) => {
      const v = s.toLowerCase();
      if (v === '*' || v === `${self.protocol}`) return true;
      if (v === selfOrigin.toLowerCase()) return true;
      if (v.startsWith('*.')) return self.hostname.endsWith(v.slice(1));
      if (v.startsWith('https://*.')) return self.protocol === 'https:' && self.hostname.endsWith(v.slice('https://*'.length));
      return false;
    });
    if (!ok) return { frameable: false, reason: `frame-ancestors: ${sources.join(' ') || "'none'"}` };
  }
  return { frameable: true, reason: 'no framing restriction' };
}

export const onRequestGet: PagesFunction<Env> = async ({ request, waitUntil }) => {
  const reqUrl = new URL(request.url);
  const raw = (reqUrl.searchParams.get('url') || '').trim();
  let target: URL;
  try {
    target = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw.replace(/^\/+/, '')}`);
  } catch {
    return json({ error: 'invalid_url' }, 422);
  }
  if (!raw || raw.length > 2000 || !/^https?:$/.test(target.protocol)) return json({ error: 'invalid_url' }, 422);

  const cacheKey = new Request(`${reqUrl.origin}/api/frameable?u=${encodeURIComponent(target.href)}`);
  const cache = (caches as unknown as { default: Cache }).default;
  const hit = await cache.match(cacheKey);
  if (hit) return hit;

  let body: { frameable: boolean | null; reason: string };
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 6000);
    const res = await fetch(target.href, {
      method: 'GET',
      redirect: 'follow',
      signal: ctl.signal,
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; VibeTV frame check)', accept: 'text/html' },
    });
    clearTimeout(t);
    res.body?.cancel().catch(() => {});
    body = verdict(res.headers, reqUrl.origin);
  } catch {
    body = { frameable: null, reason: 'check failed' };
  }
  const out = json(body, 200, { 'cache-control': `public, max-age=${body.frameable === null ? 300 : TTL_S}` });
  waitUntil(cache.put(cacheKey, out.clone()));
  return out;
};
