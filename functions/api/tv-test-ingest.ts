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
// Per-run caps: a real 'full' run sends a few hundred events and well under 100 KB.
const MAX_EVENTS_PER_RUN = 20_000;
const MAX_BYTES_PER_RUN = 4 * 1024 * 1024;
const MAX_RUNS_PER_CHANNEL_PER_DAY = 50;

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
      const recent = await env.DB.prepare('SELECT COUNT(*) AS n FROM tv_test_runs WHERE channel_id = ? AND started_at > ?')
        .bind(ch.id, new Date(Date.now() - 86_400_000).toISOString())
        .first<{ n: number }>();
      if ((recent?.n ?? 0) >= MAX_RUNS_PER_CHANNEL_PER_DAY) return reply({ error: 'run_limit_reached' }, 429);
      const id = crypto.randomUUID();
      const [, ins] = await env.DB.batch([
        env.DB.prepare('INSERT INTO tv_test_runs (id, channel_id, profile, device) VALUES (?, ?, ?, ?)').bind(id, ch.id, profile, device),
        env.DB.prepare('SELECT id, run_code FROM tv_test_runs WHERE id = ?').bind(id),
        env.DB.prepare('INSERT INTO tv_test_run_usage (run_id, events, bytes) VALUES (?, 0, ?)').bind(id, device.length),
      ]);
      const row = (ins.results as { id: string; run_code: string }[])[0];
      return reply({ runId: row.id, runCode: row.run_code });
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
      let batchBytes = 0;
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
        batchBytes += payload.length + phase.length + kind.length;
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
      // Reserve this batch against the run's caps in one atomic statement before inserting anything.
      const n = stmts.length;
      const reserved = await env.DB.prepare(
        `INSERT INTO tv_test_run_usage (run_id, events, bytes) VALUES (?1, ?2, ?3)
         ON CONFLICT(run_id) DO UPDATE SET events = events + ?2, bytes = bytes + ?3
         WHERE events + ?2 <= ?4 AND bytes + ?3 <= ?5
         RETURNING events`,
      )
        .bind(runId, n, batchBytes, MAX_EVENTS_PER_RUN, MAX_BYTES_PER_RUN)
        .first<{ events: number }>();
      if (!reserved || n > MAX_EVENTS_PER_RUN || batchBytes > MAX_BYTES_PER_RUN) {
        return reply({ error: 'run_cap_reached', maxEvents: MAX_EVENTS_PER_RUN, maxBytes: MAX_BYTES_PER_RUN }, 413);
      }
      await env.DB.batch(stmts);
      return reply({ inserted: stmts.length });
    }

    if (body.action === 'end') {
      const runId = body.runId;
      if (typeof runId !== 'string' || !UUID_RE.test(runId)) return reply({ error: { fieldErrors: { runId: ['Invalid uuid'] } } }, 400);
      const verdict = jsonField(body.verdict);
      if (verdict === null) return reply({ error: { fieldErrors: { verdict: ['Too large'] } } }, 400);
      await env.DB.prepare('UPDATE tv_test_runs SET ended_at = ?, verdict = ? WHERE id = ? AND ended_at IS NULL').bind(new Date().toISOString(), verdict, runId).run();
      return reply({ ok: true });
    }

    return reply({ error: { fieldErrors: { action: ["Expected 'start' | 'batch' | 'end'"] } } }, 400);
  } catch (err) {
    console.error('tv-test-ingest failed:', err);
    return reply({ error: 'Ingest failed' }, 500);
  }
};
