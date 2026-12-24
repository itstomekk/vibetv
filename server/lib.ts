// Shared helpers for the VibeTV Pages Functions.
export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  // HMAC key for the session cookie (Pages secret). Without it every login route answers 500.
  SESSION_SECRET?: string;
  // Admin password login (Pages secret). Logs in as ADMIN_USER_EMAIL's account.
  ADMIN_PASSWORD?: string;
  ADMIN_USER_EMAIL?: string; // plain var in wrangler.toml
  // Optional magic-link email through Resend. Without RESEND_API_KEY links are not sent (logged as skipped).
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
}

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });

// Public JSON API (REST, MCP, TV telemetry) is called from scripts and TVs on other origins.
export const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-api-key, content-type, mcp-session-id, mcp-protocol-version',
  'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS',
};

const enc = new TextEncoder();

export const hex = (buf: ArrayBuffer | Uint8Array) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function sha256Hex(value: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', enc.encode(value)));
}

export async function hmacHex(secret: string, msg: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
}

export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export const randomHex = (bytes: number) => hex(crypto.getRandomValues(new Uint8Array(bytes)));

export const nowIso = () => new Date().toISOString();

// ---- session cookie ---------------------------------------------------------
// The cookie carries a random session id, signed with SESSION_SECRET. The id's sha256 must also exist in
// the `sessions` table, so logout, "sign out everywhere" or deleting the user revokes it on the server.
export const COOKIE = 'vtv_session';
const SESSION_TTL_S = 30 * 24 * 3600;

export interface Session {
  uid: string;
  email: string;
  exp: number; // unix seconds
  sid: string;
}

const b64url = (s: string) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s: string) => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))));

export async function makeSessionCookie(env: Env, uid: string, email: string): Promise<string> {
  const sid = randomHex(32);
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_S;
  const now = Math.floor(Date.now() / 1000);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now),
    env.DB.prepare('INSERT INTO sessions (id_hash, user_id, expires_at) VALUES (?, ?, ?)').bind(await sha256Hex(sid), uid, exp),
  ]);
  const payload = b64url(JSON.stringify({ uid, email, exp, sid }));
  const sig = await hmacHex(env.SESSION_SECRET!, payload);
  return `${COOKIE}=${payload}.${sig}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_TTL_S}`;
}

export const clearSessionCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

export async function readSession(request: Request, env: Env): Promise<Session | null> {
  if (!env.SESSION_SECRET) return null;
  const raw = (request.headers.get('cookie') || '')
    .split(/;\s*/)
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  if (!raw) return null;
  const [payload, sig] = raw.split('.');
  if (!payload || !sig || !safeEqual(sig, await hmacHex(env.SESSION_SECRET, payload))) return null;
  let s: Session;
  try {
    s = JSON.parse(unb64url(payload)) as Session;
  } catch {
    return null;
  }
  if (!s.uid || !s.sid || typeof s.sid !== 'string' || s.exp < Date.now() / 1000) return null;
  const row = await env.DB.prepare('SELECT user_id, expires_at FROM sessions WHERE id_hash = ?')
    .bind(await sha256Hex(s.sid))
    .first<{ user_id: string; expires_at: number }>();
  if (!row || row.user_id !== s.uid || row.expires_at < Date.now() / 1000) return null;
  return s;
}

export async function revokeSession(env: Env, s: Session | null): Promise<void> {
  if (s) await env.DB.prepare('DELETE FROM sessions WHERE id_hash = ?').bind(await sha256Hex(s.sid)).run();
}

// ---- same-origin check for cookie-authenticated writes --------------------------
// Browsers attach the session cookie to cross-site requests too. Refuse a write when the browser says it
// came from another site: a mismatched Origin header, or Sec-Fetch-Site: cross-site / same-site.
// Requests with neither header (scripts, curl) are not cross-site browser requests and pass.
export function crossSite(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (origin) return origin !== new URL(request.url).origin;
  const site = request.headers.get('sec-fetch-site');
  return !!site && site !== 'same-origin' && site !== 'none';
}

// ---- rate limit (fixed window, salted IP hash) --------------------------------
export async function rateLimited(env: Env, request: Request, purpose: string, max: number, windowS: number): Promise<boolean> {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const key = `${purpose}:${(await hmacHex(env.SESSION_SECRET || 'vibetv', ip)).slice(0, 32)}`;
  const now = Math.floor(Date.now() / 1000);
  const start = now - (now % windowS);
  const row = await env.DB.prepare(
    `INSERT INTO rate_limits (key, window_start, hits) VALUES (?1, ?2, 1)
     ON CONFLICT(key) DO UPDATE SET hits = CASE WHEN window_start = ?2 THEN hits + 1 ELSE 1 END, window_start = ?2
     RETURNING hits`,
  ).bind(key, start).first<{ hits: number }>();
  return (row?.hits ?? 0) > max;
}

export const PUBLIC_ORIGIN = (request: Request) => new URL(request.url).origin;
