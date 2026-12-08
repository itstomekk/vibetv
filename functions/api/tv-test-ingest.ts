import { json, CORS, rateLimited, type Env } from '../../server/lib';

/**
 * POST /api/tv-test-ingest — TV self-test telemetry from an unauthenticated TV (port of the
 * Supabase edge function of the same name).
 *   start { slug, profile, device }  -> { runId, runCode }
 *   batch { runId, events: [...] }   -> { inserted }
 *   end   { runId, verdict }         -> { ok }
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const MAX_JSON = 20_000; // bytes per payload/device/verdict

function jsonField(v: unknown): string | null {
  const s = JSON.stringify(isObj(v) ? v : {});
  return s.length > MAX_JSON ? null : s;
}

const reply = (body: unknown, status = 200) => json(body, status, CORS);

export const onRequestOptions: PagesFunction<Env> = async () => new Response('ok', { headers: CORS });

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return reply({ error: 'Invalid JSON' }, 400);
  }
  if (!isObj(body)) return reply({ error: 'Invalid body' }, 400);
  if (await rateLimited(env, request, 'tv-ingest', 600, 3600)) return reply({ error: 'rate_limited' }, 429);

  try {
    if (body.action === 'start') {
      const slug = body.slug;
      const profile = body.profile ?? 'short';
      if (typeof slug !== 'string' || !slug || slug.length > 200) return reply({ error: { fieldErrors: { slug: ['Required'] } } }, 400);
      if (typeof profile !== 'string' || profile.length > 32) return reply({ error: { fieldErrors: { profile: ['Invalid'] } } }, 400);
      const device = jsonField(body.device);
      if (device === null) return reply({ error: { fieldErrors: { device: ['Too large'] } } }, 400);
      const ch = await env.DB.prepare('SELECT id FROM channels WHERE slug = ?').bind(slug).first<{ id: string }>();
      if (!ch) return reply({ error: 'Channel not found' }, 404);
      const id = crypto.randomUUID();
      const row = await env.DB.prepare(
        'INSERT INTO tv_test_runs (id, channel_id, profile, device) VALUES (?, ?, ?, ?) RETURNING id, run_code',
      )
        .bind(id, ch.id, profile, device)
        .first<{ id: string; run_code: string }>();
      return reply({ runId: row!.id, runCode: row!.run_code });
    }

    if (body.action === 'batch') {
      const runId = body.runId;
      const events = body.events;
      if (typeof runId !== 'string' || !UUID_RE.test(runId)) return reply({ error: { fieldErrors: { runId: ['Invalid uuid'] } } }, 400);
      if (!Array.isArray(events) || events.length > 500) return reply({ error: { fieldErrors: { events: ['Array of at most 500'] } } }, 400);
      if (events.length === 0) return reply({ inserted: 0 });
      const run = await env.DB.prepare('SELECT 1 AS ok FROM tv_test_runs WHERE id = ?').bind(runId).first();
      if (!run) return reply({ error: 'Run not found' }, 404);
      const stmts: D1PreparedStatement[] = [];
      for (const e of events) {
        if (!isObj(e)) return reply({ error: { fieldErrors: { events: ['Each event must be an object'] } } }, 400);
        const phase = e.phase ?? '';
        const kind = e.kind;
        if (typeof phase !== 'string' || phase.length > 64) return reply({ error: { fieldErrors: { phase: ['Max 64 chars'] } } }, 400);
        if (typeof kind !== 'string' || !kind || kind.length > 64) return reply({ error: { fieldErrors: { kind: ['Required, max 64'] } } }, 400);
        if (e.ts !== undefined && typeof e.ts !== 'number') return reply({ error: { fieldErrors: { ts: ['Number'] } } }, 400);
        const payload = jsonField(e.payload);
        if (payload === null) return reply({ error: { fieldErrors: { payload: ['Too large'] } } }, 400);
        const ts = new Date(typeof e.ts === 'number' ? e.ts : Date.now());
        stmts.push(
          env.DB.prepare('INSERT INTO tv_test_events (run_id, phase, kind, ts, payload) VALUES (?, ?, ?, ?, ?)').bind(
            runId,
            phase,
            kind,
            isNaN(ts.getTime()) ? new Date().toISOString() : ts.toISOString(),
            payload,
          ),
        );
      }
      await env.DB.batch(stmts);
      return reply({ inserted: stmts.length });
    }

    if (body.action === 'end') {
      const runId = body.runId;
      if (typeof runId !== 'string' || !UUID_RE.test(runId)) return reply({ error: { fieldErrors: { runId: ['Invalid uuid'] } } }, 400);
      const verdict = jsonField(body.verdict);
      if (verdict === null) return reply({ error: { fieldErrors: { verdict: ['Too large'] } } }, 400);
      await env.DB.prepare('UPDATE tv_test_runs SET ended_at = ?, verdict = ? WHERE id = ?').bind(new Date().toISOString(), verdict, runId).run();
      return reply({ ok: true });
    }

    return reply({ error: { fieldErrors: { action: ["Expected 'start' | 'batch' | 'end'"] } } }, 400);
  } catch (err) {
    console.error('tv-test-ingest failed:', err);
    return reply({ error: 'Ingest failed' }, 500);
  }
};
