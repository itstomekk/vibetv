import { json, readSession, crossSite, type Env } from '../../server/lib';
import { runDb, isAdmin, DbError, type DbRequest } from '../../server/db';

// POST /api/db  { table, action, columns?, filters?, order?, limit?, values?, returning?, count?, head? }
// -> { data, count?, error: null } or { data: null, error: { message, code } } with a 4xx status.
// Used by src/integrations/supabase/client.ts (the small Supabase-compatible client).
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  let body: DbRequest;
  try {
    body = await request.json();
  } catch {
    return json({ data: null, error: { message: 'Invalid JSON', code: 'invalid_json' } }, 400);
  }
  if (!body || typeof body.table !== 'string' || !['select', 'insert', 'update', 'delete'].includes(body.action)) {
    return json({ data: null, error: { message: 'table and action are required', code: 'bad_request' } }, 400);
  }
  const session = await readSession(request, env);
  // Cookie-authenticated writes must come from this site (CSRF guard). Reads stay open: CORS hides the answer.
  if (body.action !== 'select' && crossSite(request)) {
    return json({ data: null, error: { message: 'Cross-site write refused', code: 'cross_site_request' } }, 403);
  }
  try {
    const out = await runDb({ db: env.DB, session, isAdmin: await isAdmin(env.DB, session?.uid) }, body);
    return json({ data: out.data, count: out.count ?? null, error: null });
  } catch (e) {
    if (e instanceof DbError) return json({ data: null, error: { message: e.message, code: e.code } }, e.status);
    const msg = e instanceof Error ? e.message : String(e);
    const conflict = /UNIQUE constraint failed/i.test(msg);
    const fk = /FOREIGN KEY constraint failed/i.test(msg);
    const notNull = /NOT NULL constraint failed/i.test(msg);
    if (conflict) return json({ data: null, error: { message: 'duplicate key value violates unique constraint', code: '23505' } }, 409);
    if (fk || notNull) return json({ data: null, error: { message: msg.replace(/^.*?:\s*/, ''), code: fk ? '23503' : '23502' } }, 400);
    console.error('db error', msg);
    return json({ data: null, error: { message: 'Database error', code: 'internal' } }, 500);
  }
};
