import {
  json,
  readSession,
  makeSessionCookie,
  clearSessionCookie,
  sha256Hex,
  randomHex,
  safeEqual,
  rateLimited,
  revokeSession,
  crossSite,
  type Env,
} from '../../../server/lib';

// Login for the control room (replaces Supabase auth; passwords could not be exported).
//   GET  /api/auth/me                 -> { user: {id, email} | null, email_enabled }
//   POST /api/auth/request {email}    -> 200 { ok: true } always (no account enumeration); emails a one-time
//                                        link, only to addresses on allowed_admin_emails
//   GET  /api/auth/verify?token=...   -> sets the session cookie, 302 to /admin (or ?next=)
//   POST /api/auth/password {password}-> admin password login as ADMIN_USER_EMAIL's account
//   POST /api/auth/logout             -> revokes this session on the server and clears the cookie
//   POST /api/auth/logout-all         -> revokes every session of the signed-in user
// POSTs from another site (Origin / Sec-Fetch-Site) are refused with 403.
// Accounts are keyed by email: a migrated user's first magic-link login lands on their own rows.
const LINK_TTL_S = 20 * 60;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

async function userByEmail(db: D1Database, email: string) {
  return db.prepare('SELECT id, email FROM profiles WHERE lower(email) = ?').bind(email).first<{ id: string; email: string }>();
}

async function sendLink(env: Env, to: string, link: string): Promise<boolean> {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) {
    console.log('auth: RESEND_API_KEY or EMAIL_FROM not set, magic link email skipped');
    return false;
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to: [to],
      subject: 'Your VibeTV login link',
      text: `Open this link to sign in to the VibeTV control room (valid 20 minutes, works once):\n\n${link}\n\nIf you did not ask for it, ignore this email.`,
    }),
  });
  if (!res.ok) console.log('auth: Resend send failed', res.status);
  return res.ok;
}

const safeNext = (n: string | null) => (n && n.startsWith('/') && !n.startsWith('//') ? n : '/admin');

export const onRequest: PagesFunction<Env, 'action'> = async ({ request, env, params }) => {
  const action = String(params.action);
  const method = request.method.toUpperCase();
  if (!env.SESSION_SECRET) return json({ error: 'Server configuration error' }, 500);

  if (action === 'me' && method === 'GET') {
    const s = await readSession(request, env);
    let user = null;
    if (s) {
      const row = await env.DB.prepare('SELECT id, email FROM profiles WHERE id = ?').bind(s.uid).first<{ id: string; email: string }>();
      if (row) user = { id: row.id, email: row.email };
    }
    return json({ user, email_enabled: !!(env.RESEND_API_KEY && env.EMAIL_FROM) });
  }

  if (action === 'request' && method === 'POST') {
    if (crossSite(request)) return json({ error: 'cross_site_request' }, 403);
    let email = '';
    try {
      email = String(((await request.json()) as { email?: unknown }).email ?? '').trim().toLowerCase();
    } catch {
      return json({ error: 'invalid_json' }, 400);
    }
    if (!EMAIL_RE.test(email) || email.length > 320) return json({ error: 'invalid_email' }, 422);
    if (await rateLimited(env, request, 'auth-request', 5, 900)) return json({ error: 'rate_limited' }, 429);
    // Links go only to addresses on the admin allowlist (Settings). Same answer either way: no enumeration.
    const known = await env.DB.prepare('SELECT 1 AS ok FROM allowed_admin_emails WHERE lower(email) = ?').bind(email).first();
    if (known) {
      const token = randomHex(32);
      await env.DB.prepare('DELETE FROM login_tokens WHERE expires_at < ?').bind(Math.floor(Date.now() / 1000)).run();
      await env.DB.prepare('INSERT INTO login_tokens (token_hash, email, expires_at) VALUES (?, ?, ?)')
        .bind(await sha256Hex(token), email, Math.floor(Date.now() / 1000) + LINK_TTL_S)
        .run();
      const next = new URL(request.url).searchParams.get('next');
      const link = `${new URL(request.url).origin}/api/auth/verify?token=${token}${next ? `&next=${encodeURIComponent(safeNext(next))}` : ''}`;
      await sendLink(env, email, link);
    }
    return json({ ok: true });
  }

  if (action === 'verify' && method === 'GET') {
    const url = new URL(request.url);
    const token = url.searchParams.get('token') || '';
    if (!/^[0-9a-f]{64}$/.test(token)) return new Response('Invalid or expired link', { status: 400 });
    const hash = await sha256Hex(token);
    const row = await env.DB.prepare('DELETE FROM login_tokens WHERE token_hash = ? RETURNING email, expires_at')
      .bind(hash)
      .first<{ email: string; expires_at: number }>();
    if (!row || row.expires_at < Date.now() / 1000) return new Response('Invalid or expired link', { status: 400 });
    let user = await userByEmail(env.DB, row.email);
    if (!user) {
      // Allowed admin email signing in for the first time: same as Supabase's handle_new_user trigger.
      const id = crypto.randomUUID();
      await env.DB.batch([
        env.DB.prepare('INSERT INTO profiles (id, email, display_name) VALUES (?, ?, ?)').bind(id, row.email, row.email.split('@')[0]),
        env.DB.prepare("INSERT INTO user_roles (user_id, role) VALUES (?, 'admin')").bind(id),
      ]);
      user = { id, email: row.email };
    }
    return new Response(null, {
      status: 302,
      headers: { location: safeNext(url.searchParams.get('next')), 'set-cookie': await makeSessionCookie(env, user.id, user.email) },
    });
  }

  if (action === 'password' && method === 'POST') {
    if (crossSite(request)) return json({ error: 'cross_site_request' }, 403);
    if (!env.ADMIN_PASSWORD || !env.ADMIN_USER_EMAIL) return json({ error: 'Password login is not configured' }, 500);
    if (await rateLimited(env, request, 'auth-password', 10, 900)) return json({ error: 'rate_limited' }, 429);
    let password: unknown;
    try {
      password = ((await request.json()) as { password?: unknown }).password;
    } catch {
      return json({ error: 'invalid_json' }, 400);
    }
    if (typeof password !== 'string' || !safeEqual(password, env.ADMIN_PASSWORD)) {
      await new Promise((r) => setTimeout(r, 800)); // slow down guessing
      return json({ error: 'Wrong password' }, 401);
    }
    const user = await userByEmail(env.DB, env.ADMIN_USER_EMAIL.toLowerCase());
    if (!user) return json({ error: 'Admin account missing' }, 500);
    return json({ user: { id: user.id, email: user.email } }, 200, { 'set-cookie': await makeSessionCookie(env, user.id, user.email) });
  }

  if (action === 'logout' && method === 'POST') {
    if (crossSite(request)) return json({ error: 'cross_site_request' }, 403);
    await revokeSession(env, await readSession(request, env));
    return json({ ok: true }, 200, { 'set-cookie': clearSessionCookie() });
  }

  // Sign out on every device: deletes all of this user's server-side sessions.
  if (action === 'logout-all' && method === 'POST') {
    if (crossSite(request)) return json({ error: 'cross_site_request' }, 403);
    const s = await readSession(request, env);
    if (!s) return json({ error: 'Login required' }, 401);
    const r = await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(s.uid).run();
    return json({ ok: true, revoked: r.meta.changes ?? 0 }, 200, { 'set-cookie': clearSessionCookie() });
  }

  return json({ error: 'Not found' }, 404);
};
