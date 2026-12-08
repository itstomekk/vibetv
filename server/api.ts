// Shared logic for the public REST API (/api/v1) and the MCP endpoint (/api/mcp):
// API-key authentication and the screen/slide operations both expose.
import { sha256Hex, nowIso, type Env } from './lib';
import { decodeRow, encodeVal } from './db';
import { TABLES } from './schema';

export const SLIDE_TYPES = ['image', 'video', 'youtube', 'website', 'text'] as const;

export const CHANNEL_FIELDS = new Set([
  'name', 'slug', 'description', 'default_duration', 'transition_style',
  'autoplay_videos', 'mute_videos', 'ticker_enabled', 'ticker_height',
  'ticker_bg_color', 'ticker_bg_opacity', 'ticker_text', 'ticker_speed',
  'ticker_font_family', 'ticker_mode', 'show_progress_border',
  'progress_border_width', 'progress_border_color', 'logo_url',
  'logo_max_width', 'logo_x', 'logo_y', 'logo_enabled',
  'clock_enabled', 'clock_position', 'clock_show_blockheight',
  'clock_font_family', 'clock_font_size', 'clock_color',
  'clock_blockheight_font_size', 'clock_blockheight_color',
]);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown) => typeof v === 'string' && UUID_RE.test(v);

export class ApiError extends Error {
  constructor(message: string | Record<string, string[]>, public status = 400) {
    super(typeof message === 'string' ? message : JSON.stringify(message));
    this.detail = message;
  }
  detail: string | Record<string, string[]>;
}

/** Returns the owner user id of an active API key, or null. Accepts "Bearer <key>" or x-api-key. */
export async function apiKeyUser(env: Env, request: Request): Promise<string | null> {
  const auth = request.headers.get('authorization') ?? request.headers.get('x-api-key') ?? '';
  const raw = auth.replace(/^Bearer\s+/i, '').trim();
  if (!raw || raw.length > 200) return null;
  const row = await env.DB.prepare('SELECT id, user_id, is_active FROM api_keys WHERE key_hash = ?')
    .bind(await sha256Hex(raw))
    .first<{ id: string; user_id: string; is_active: number }>();
  if (!row || !row.is_active) return null;
  await env.DB.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').bind(nowIso(), row.id).run();
  return row.user_id;
}

export const playerUrl = (origin: string, slug: string) => `${origin}/s/${slug}`;

// ---- slide validation (same limits as the old zod schema) ----------------------
type Slide = Record<string, unknown>;
export function parseSlide(input: unknown, partial: boolean): Slide {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ApiError({ body: ['Expected an object'] });
  const i = input as Record<string, unknown>;
  const out: Slide = {};
  const errs: Record<string, string[]> = {};
  const str = (k: string, max: number) => {
    if (i[k] === undefined) return;
    if (typeof i[k] !== 'string' || (i[k] as string).length > max) errs[k] = [`String of at most ${max} characters`];
    else out[k] = i[k];
  };
  str('title', 300);
  str('url', 2000);
  str('content', 10000);
  str('notes', 2000);
  str('thumbnail_url', 2000);
  if (i.type !== undefined) {
    if (!SLIDE_TYPES.includes(i.type as never)) errs.type = [`One of ${SLIDE_TYPES.join(', ')}`];
    else out.type = i.type;
  } else if (!partial) errs.type = ['Required'];
  if (i.media_id !== undefined) {
    if (!isUuid(i.media_id)) errs.media_id = ['Invalid uuid'];
    else out.media_id = i.media_id;
  }
  if (i.duration !== undefined) {
    const d = i.duration;
    if (typeof d !== 'number' || !Number.isInteger(d) || d <= 0 || d > 86400) errs.duration = ['Integer 1..86400'];
    else out.duration = d;
  }
  if (i.enabled !== undefined) {
    if (typeof i.enabled !== 'boolean') errs.enabled = ['Boolean'];
    else out.enabled = i.enabled;
  }
  if (partial && i.order_index !== undefined) {
    const o = i.order_index;
    if (typeof o !== 'number' || !Number.isInteger(o) || o < 0) errs.order_index = ['Integer >= 0'];
    else out.order_index = o;
  }
  if (Object.keys(errs).length) throw new ApiError(errs);
  if (!partial && out.title === undefined) out.title = '';
  return out;
}

export function pickChannelFields(input: Record<string, unknown>) {
  const patch: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) if (CHANNEL_FIELDS.has(k)) patch[k] = v;
  return patch;
}

const enc = (table: string, values: Record<string, unknown>) => {
  const kinds = TABLES[table];
  const keys = Object.keys(values);
  return { keys, vals: keys.map((k) => encodeVal(kinds[k], values[k])) };
};

export async function insertRow(db: D1Database, table: string, values: Record<string, unknown>) {
  const v = { id: crypto.randomUUID(), ...values };
  const { keys, vals } = enc(table, v);
  const row = await db
    .prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')}) RETURNING *`)
    .bind(...vals)
    .first<Record<string, unknown>>();
  return decodeRow(table, row!);
}

export async function updateRow(db: D1Database, table: string, id: string, values: Record<string, unknown>) {
  const v = { ...values };
  if ('updated_at' in TABLES[table]) v.updated_at = nowIso();
  const { keys, vals } = enc(table, v);
  const row = await db
    .prepare(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ? RETURNING *`)
    .bind(...vals, id)
    .first<Record<string, unknown>>();
  return row ? decodeRow(table, row) : null;
}

export async function findChannel(db: D1Database, userId: string, slug: string) {
  const row = await db.prepare('SELECT * FROM channels WHERE user_id = ? AND slug = ?').bind(userId, slug).first<Record<string, unknown>>();
  return row ? decodeRow('channels', row) : null;
}

export async function listSlides(db: D1Database, channelId: string, cols = '*') {
  const { results } = await db
    .prepare(`SELECT ${cols} FROM playlist_items WHERE channel_id = ? ORDER BY order_index ASC`)
    .bind(channelId)
    .all<Record<string, unknown>>();
  return results.map((r) => decodeRow('playlist_items', r));
}

export async function appendSlide(db: D1Database, userId: string, channel: Record<string, unknown>, slide: Slide) {
  const last = await db
    .prepare('SELECT MAX(order_index) AS m FROM playlist_items WHERE channel_id = ?')
    .bind(channel.id)
    .first<{ m: number | null }>();
  return insertRow(db, 'playlist_items', {
    ...slide,
    channel_id: channel.id,
    user_id: userId,
    duration: slide.duration ?? channel.default_duration ?? 10,
    enabled: slide.enabled ?? true,
    order_index: (last?.m ?? -1) + 1,
  });
}

export async function listMedia(db: D1Database, userId: string, type: string | null, limit: number, cols: string) {
  const typeSql = type === 'image' || type === 'video' ? ' AND type = ?' : '';
  const { results } = await db
    .prepare(`SELECT ${cols} FROM media WHERE user_id = ?${typeSql} ORDER BY created_at DESC LIMIT ?`)
    .bind(...[userId, ...(typeSql ? [type] : []), Math.min(Math.max(limit || 50, 1), 200)])
    .all<Record<string, unknown>>();
  return results.map((r) => decodeRow('media', r));
}

export const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
