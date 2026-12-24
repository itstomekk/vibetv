// Generic table access for the browser client (replaces the Supabase PostgREST client).
// Each table carries the row-level rules the Lovable/Supabase project had in its RLS policies,
// enforced here on the server. Only eq / is-null filters, order and limit are supported:
// that is everything the frontend uses.
import { TABLES, type ColKind } from './schema';
import { nowIso, type Session } from './lib';

type Access = 'public' | 'own' | 'channel' | 'run' | 'auth' | 'admin' | 'none';
interface Policy {
  read: Access;
  write: Access;
  ownCol?: string; // for 'own' (default user_id)
  hidden?: string[]; // never returned to the browser
  deleteOnly?: boolean; // writes limited to delete (legacy tables nothing creates any more)
}

export const POLICY: Record<string, Policy> = {
  profiles: { read: 'own', write: 'none', ownCol: 'id' },
  user_roles: { read: 'own', write: 'none' },
  allowed_admin_emails: { read: 'admin', write: 'admin' },
  channels: { read: 'public', write: 'own' },
  media: { read: 'public', write: 'own' },
  playlist_items: { read: 'public', write: 'own' },
  overlays: { read: 'public', write: 'own' },
  channel_overlays: { read: 'public', write: 'channel' },
  player_configs: { read: 'public', write: 'channel', hidden: ['exit_pin_hash'] },
  // Legacy Lovable tables. Nothing in the app validates or shows these tokens, so the migrated rows are
  // disabled (is_active = 0) and new ones cannot be created: their schema default would store a raw token.
  // Delete stays allowed because the screen delete cleans them up.
  access_tokens: { read: 'channel', write: 'channel', hidden: ['token'], deleteOnly: true },
  hub_tokens: { read: 'own', write: 'own', hidden: ['token'], deleteOnly: true },
  // New API keys arrive as sha256 hashes from the browser (the raw key is shown once and never sent).
  api_keys: { read: 'own', write: 'own', hidden: ['key_hash'] },
  // Old policy: anyone (even logged out) could edit synth presets. Writes now need a login.
  synth_presets: { read: 'public', write: 'auth' },
  synth_assignments: { read: 'public', write: 'auth' },
  tv_test_runs: { read: 'channel', write: 'none' },
  tv_test_events: { read: 'run', write: 'none' },
};

export class DbError extends Error {
  constructor(message: string, public status = 400, public code = 'bad_request') {
    super(message);
  }
}

export interface Filter {
  col: string;
  op: 'eq' | 'is';
  val: unknown;
}
export interface DbRequest {
  table: string;
  action: 'select' | 'insert' | 'update' | 'delete';
  columns?: string; // select list, PostgREST style: "*, channels(slug, name)"
  filters?: Filter[];
  order?: { col: string; asc?: boolean }[];
  limit?: number;
  values?: Record<string, unknown> | Record<string, unknown>[];
  returning?: string | null; // select list for insert/update/delete ... .select()
  count?: boolean;
  head?: boolean;
}

interface Ctx {
  db: D1Database;
  session: Session | null;
  isAdmin: boolean;
}

const MAX_ROWS = 5000;
const ident = /^[a-z_][a-z0-9_]*$/;

function cols(table: string): Record<string, ColKind> {
  const c = TABLES[table];
  if (!c || !POLICY[table]) throw new DbError(`Unknown table ${table}`, 404, 'unknown_table');
  return c;
}

function checkCol(table: string, col: string) {
  if (!ident.test(col) || !(col in cols(table))) throw new DbError(`Unknown column ${table}.${col}`);
}

export function encodeVal(kind: ColKind | undefined, v: unknown): unknown {
  if (v === null || v === undefined) return null;
  switch (kind) {
    case 'bool':
      return v ? 1 : 0;
    case 'json':
    case 'array':
      return JSON.stringify(v);
    case 'int':
    case 'num':
      return typeof v === 'number' ? v : Number(v);
    default:
      return typeof v === 'string' ? v : String(v);
  }
}

export function decodeRow(table: string, row: Record<string, unknown>): Record<string, unknown> {
  const kinds = TABLES[table];
  const hidden = POLICY[table]?.hidden ?? [];
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (hidden.includes(k)) continue;
    const kind = kinds[k];
    if (v === null || v === undefined) out[k] = null;
    else if (kind === 'bool') out[k] = v === 1 || v === true || v === '1';
    else if (kind === 'json' || kind === 'array') {
      try {
        out[k] = typeof v === 'string' ? JSON.parse(v) : v;
      } catch {
        out[k] = v;
      }
    } else out[k] = v;
  }
  return out;
}

// Access check: returns an SQL condition (+ binds) restricting rows, or throws when denied outright.
function accessClause(table: string, access: Access, ctx: Ctx): { sql: string; binds: unknown[] } {
  const uid = ctx.session?.uid;
  switch (access) {
    case 'public':
      return { sql: '1=1', binds: [] };
    case 'none':
      throw new DbError('Not allowed', 403, 'forbidden');
    case 'auth':
      if (!uid) throw new DbError('Login required', 401, 'unauthorized');
      return { sql: '1=1', binds: [] };
    case 'admin':
      if (!uid) throw new DbError('Login required', 401, 'unauthorized');
      if (!ctx.isAdmin) throw new DbError('Admin only', 403, 'forbidden');
      return { sql: '1=1', binds: [] };
  }
  if (!uid) {
    // Logged-out reads of owner-only tables return no rows (Supabase RLS behaviour); writes are refused.
    return { sql: '0=1', binds: [] };
  }
  if (access === 'own') return { sql: `${table}.${POLICY[table].ownCol ?? 'user_id'} = ?`, binds: [uid] };
  if (access === 'channel') return { sql: `${table}.channel_id IN (SELECT id FROM channels WHERE user_id = ?)`, binds: [uid] };
  // run
  return {
    sql: `${table}.run_id IN (SELECT r.id FROM tv_test_runs r JOIN channels c ON c.id = r.channel_id WHERE c.user_id = ?)`,
    binds: [uid],
  };
}

interface SelectPlan {
  cols: string[] | '*';
  embeds: { name: string; table: string; fk: string; sub: SelectPlan }[];
}

function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0,
    cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function planSelect(table: string, list: string | null | undefined): SelectPlan {
  const items = splitTop(list && list.trim() ? list : '*');
  const plan: SelectPlan = { cols: [], embeds: [] };
  let star = false;
  for (const item of items) {
    const m = item.match(/^(?:([a-z_]+):)?([a-z_]+)(?:!inner)?\((.*)\)$/s);
    if (m) {
      const rel = m[2];
      cols(rel);
      const fk = `${rel.replace(/s$/, '')}_id`;
      checkCol(table, fk);
      plan.embeds.push({ name: m[1] || rel, table: rel, fk, sub: planSelect(rel, m[3]) });
    } else if (item === '*') star = true;
    else {
      checkCol(table, item);
      (plan.cols as string[]).push(item);
    }
  }
  if (star) plan.cols = '*';
  return plan;
}

function selectList(table: string, plan: SelectPlan): string {
  const hidden = POLICY[table].hidden ?? [];
  const names = plan.cols === '*' ? Object.keys(TABLES[table]) : [...plan.cols];
  for (const e of plan.embeds) if (!names.includes(e.fk)) names.push(e.fk);
  const visible = names.filter((c) => !hidden.includes(c));
  return visible.length ? visible.map((c) => `${table}.${c}`).join(', ') : `${table}.rowid AS _rowid`;
}

async function attachEmbeds(ctx: Ctx, table: string, plan: SelectPlan, rows: Record<string, unknown>[]) {
  for (const e of plan.embeds) {
    const ids = [...new Set(rows.map((r) => r[e.fk]).filter((v) => v != null))];
    const map = new Map<unknown, Record<string, unknown>>();
    if (ids.length) {
      const acc = accessClause(e.table, POLICY[e.table].read, ctx);
      const sub = { ...e.sub, cols: e.sub.cols === '*' ? '*' : [...e.sub.cols, ...(e.sub.cols.includes('id') ? [] : ['id'])] } as SelectPlan;
      const { results } = await ctx.db
        .prepare(`SELECT ${selectList(e.table, sub)} FROM ${e.table} WHERE ${acc.sql} AND ${e.table}.id IN (${ids.map(() => '?').join(',')})`)
        .bind(...acc.binds, ...ids)
        .all<Record<string, unknown>>();
      await attachEmbeds(ctx, e.table, e.sub, results);
      for (const r of results) map.set(r.id, r);
    }
    for (const r of rows) {
      const hit = map.get(r[e.fk]);
      let val: Record<string, unknown> | null = hit ? decodeRow(e.table, hit) : null;
      if (val && e.sub.cols !== '*') {
        const keep = new Set([...e.sub.cols, ...e.sub.embeds.map((x) => x.name)]);
        val = Object.fromEntries(Object.entries(val).filter(([k]) => keep.has(k)));
      }
      r[`__embed_${e.name}`] = val;
    }
  }
}

function finishRows(table: string, plan: SelectPlan, rows: Record<string, unknown>[]) {
  return rows.map((r) => {
    const out = decodeRow(table, r);
    for (const e of plan.embeds) {
      out[e.name] = r[`__embed_${e.name}`] ?? null;
      delete out[`__embed_${e.name}`];
      if (plan.cols !== '*' && !plan.cols.includes(e.fk)) delete out[e.fk];
    }
    delete out._rowid;
    return out;
  });
}

function whereFrom(table: string, filters: Filter[] = []): { sql: string[]; binds: unknown[] } {
  const sql: string[] = [];
  const binds: unknown[] = [];
  for (const f of filters) {
    checkCol(table, f.col);
    if (POLICY[table].hidden?.includes(f.col)) throw new DbError('Cannot filter on a hidden column');
    if (f.op === 'is' || f.val === null) {
      if (f.val !== null) throw new DbError('Only "is null" is supported');
      sql.push(`${table}.${f.col} IS NULL`);
    } else if (f.op === 'eq') {
      sql.push(`${table}.${f.col} = ?`);
      binds.push(encodeVal(TABLES[table][f.col], f.val));
    } else throw new DbError(`Unsupported filter ${String(f.op)}`);
  }
  return { sql, binds };
}

async function selectRows(ctx: Ctx, table: string, plan: SelectPlan, where: string[], binds: unknown[], req: DbRequest) {
  const order = (req.order ?? []).map((o) => {
    checkCol(table, o.col);
    if (POLICY[table].hidden?.includes(o.col)) throw new DbError('Cannot order by a hidden column');
    return `${table}.${o.col} ${o.asc === false ? 'DESC' : 'ASC'}`;
  });
  const limit = Math.min(Math.max(1, Number(req.limit) || MAX_ROWS), MAX_ROWS);
  const sql =
    `SELECT ${selectList(table, plan)} FROM ${table} WHERE ${where.join(' AND ')}` +
    (order.length ? ` ORDER BY ${order.join(', ')}` : '') +
    ` LIMIT ${limit}`;
  const { results } = await ctx.db.prepare(sql).bind(...binds).all<Record<string, unknown>>();
  await attachEmbeds(ctx, table, plan, results);
  return finishRows(table, plan, results);
}

function encodeValues(table: string, values: Record<string, unknown>): Record<string, unknown> {
  const kinds = cols(table);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(values)) {
    if (v === undefined) continue;
    checkCol(table, k);
    out[k] = encodeVal(kinds[k], v);
  }
  return out;
}

async function assertChannelOwned(ctx: Ctx, channelId: unknown) {
  const row = await ctx.db
    .prepare('SELECT 1 AS ok FROM channels WHERE id = ? AND user_id = ?')
    .bind(String(channelId ?? ''), ctx.session!.uid)
    .first();
  if (!row) throw new DbError('Channel not found or not yours', 403, 'forbidden');
}

export async function runDb(ctx: Ctx, req: DbRequest): Promise<{ data: unknown; count?: number }> {
  const table = req.table;
  cols(table);
  const pol = POLICY[table];
  const { sql: fsql, binds: fbinds } = whereFrom(table, req.filters);

  if (req.action === 'select') {
    const acc = accessClause(table, pol.read, ctx);
    const where = [acc.sql, ...fsql];
    const binds = [...acc.binds, ...fbinds];
    let count: number | undefined;
    if (req.count) {
      const c = await ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where.join(' AND ')}`).bind(...binds).first<{ n: number }>();
      count = c?.n ?? 0;
      if (req.head) return { data: null, count };
    }
    return { data: await selectRows(ctx, table, planSelect(table, req.columns), where, binds, req), count };
  }

  // ---- writes ----
  if (!ctx.session) throw new DbError('Login required', 401, 'unauthorized');
  const acc = accessClause(table, pol.write, ctx);
  if (pol.deleteOnly && req.action !== 'delete') throw new DbError('This table is read-only (legacy tokens are disabled)', 403, 'forbidden');
  const ownCol = pol.ownCol ?? 'user_id';
  const kinds = cols(table);
  const retPlan = req.returning !== undefined && req.returning !== null ? planSelect(table, req.returning) : null;

  if (req.action === 'insert') {
    const list = Array.isArray(req.values) ? req.values : [req.values ?? {}];
    if (!list.length || list.length > 500) throw new DbError('Insert 1 to 500 rows');
    const ids: unknown[] = [];
    const stmts: D1PreparedStatement[] = [];
    for (const raw of list) {
      const v = { ...raw };
      if (table === 'api_keys') {
        // Only a sha256 hash may be stored, never a raw key.
        if (typeof v.key_hash !== 'string' || !/^[0-9a-f]{64}$/.test(v.key_hash)) throw new DbError('key_hash must be a sha256 hex digest', 422, 'invalid_key_hash');
        if (typeof v.key_prefix !== 'string' || v.key_prefix.length > 16) throw new DbError('key_prefix must be at most 16 characters', 422, 'invalid_key_prefix');
      }
      if (pol.write === 'own') {
        if (v[ownCol] != null && v[ownCol] !== ctx.session.uid) throw new DbError('Cannot write rows for another user', 403, 'forbidden');
        v[ownCol] = ctx.session.uid;
      }
      if (pol.write === 'channel' || (pol.write === 'own' && 'channel_id' in kinds)) await assertChannelOwned(ctx, v.channel_id);
      if ('id' in kinds && kinds.id === 'text' && v.id == null) v.id = crypto.randomUUID();
      const enc = encodeValues(table, v);
      const keys = Object.keys(enc);
      ids.push(v.id);
      stmts.push(
        ctx.db
          .prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`)
          .bind(...keys.map((k) => enc[k])),
      );
    }
    await ctx.db.batch(stmts);
    if (!retPlan) return { data: null };
    if (!('id' in kinds)) return { data: list };
    const rows = await selectRows(ctx, table, retPlan, [`${table}.id IN (${ids.map(() => '?').join(',')})`], ids, {} as DbRequest);
    return { data: rows };
  }

  if (!fsql.length) throw new DbError('Refusing to update or delete without a filter');
  const where = [acc.sql, ...fsql];
  const binds = [...acc.binds, ...fbinds];

  if (req.action === 'update') {
    const v = { ...(req.values as Record<string, unknown>) };
    // Keys and ownership never change through an update.
    delete v.id;
    delete v.created_at;
    if (pol.write === 'own') delete v[ownCol];
    if (pol.write === 'channel') delete v.channel_id;
    if (pol.write === 'own' && v.channel_id != null) await assertChannelOwned(ctx, v.channel_id);
    if (table === 'api_keys' && v.key_hash !== undefined && (typeof v.key_hash !== 'string' || !/^[0-9a-f]{64}$/.test(v.key_hash))) {
      throw new DbError('key_hash must be a sha256 hex digest', 422, 'invalid_key_hash');
    }
    if ('updated_at' in kinds) v.updated_at = nowIso();
    const enc = encodeValues(table, v);
    const keys = Object.keys(enc);
    if (!keys.length) throw new DbError('Nothing to update');
    // Collect the ids first so .select() after update returns the changed rows.
    const idCol = 'id' in kinds ? 'id' : null;
    let ids: unknown[] = [];
    if (idCol && retPlan) {
      const { results } = await ctx.db.prepare(`SELECT ${table}.id FROM ${table} WHERE ${where.join(' AND ')}`).bind(...binds).all<{ id: unknown }>();
      ids = results.map((r) => r.id);
    }
    await ctx.db
      .prepare(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE ${where.join(' AND ')}`)
      .bind(...keys.map((k) => enc[k]), ...binds)
      .run();
    if (!retPlan || !ids.length) return { data: retPlan ? [] : null };
    return { data: await selectRows(ctx, table, retPlan, [`${table}.id IN (${ids.map(() => '?').join(',')})`], ids, {} as DbRequest) };
  }

  if (req.action === 'delete') {
    let before: Record<string, unknown>[] = [];
    if (retPlan) before = await selectRows(ctx, table, retPlan, where, binds, {} as DbRequest);
    await ctx.db.prepare(`DELETE FROM ${table} WHERE ${where.join(' AND ')}`).bind(...binds).run();
    return { data: retPlan ? before : null };
  }
  throw new DbError('Unknown action');
}

export async function isAdmin(db: D1Database, uid: string | undefined): Promise<boolean> {
  if (!uid) return false;
  const r = await db.prepare("SELECT 1 AS ok FROM user_roles WHERE user_id = ? AND role = 'admin'").bind(uid).first();
  return !!r;
}
