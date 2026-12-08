import { json, CORS, PUBLIC_ORIGIN, type Env } from '../../../server/lib';
import {
  ApiError,
  apiKeyUser,
  appendSlide,
  findChannel,
  insertRow,
  isUuid,
  listMedia,
  listSlides,
  parseSlide,
  pickChannelFields,
  playerUrl,
  slugify,
  updateRow,
} from '../../../server/api';
import { TABLES } from '../../../server/schema';
import { decodeRow } from '../../../server/db';

/**
 * /api/v1 — public REST API for controlling VibeTV screens (port of the Supabase `api` edge function,
 * which lived at /functions/v1/api). Auth: `Authorization: Bearer <key>` from Settings -> API access.
 *   GET    /screens
 *   POST   /screens                       { name, slug?, ...channel fields }
 *   GET    /screens/:slug
 *   PATCH  /screens/:slug                 { any channel field }
 *   DELETE /screens/:slug
 *   GET    /screens/:slug/slides
 *   POST   /screens/:slug/slides          { title, type, url|content, duration?, notes?, enabled? }
 *   POST   /screens/:slug/slides/reorder  { ids: [slideId, ...] }
 *   PATCH  /slides/:id                    { title?, url?, duration?, enabled?, notes?, order_index? }
 *   DELETE /slides/:id
 *   GET    /media?type=image|video&limit=50
 */
const reply = (body: unknown, status = 200) => json(body, status, CORS);
const MEDIA_COLS = 'id, title, type, url, tv_url, thumb_url, width, height, duration, file_size, tv_safe, created_at';

function checkChannelPatch(patch: Record<string, unknown>) {
  const kinds = TABLES.channels;
  const errs: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(patch)) {
    const kind = kinds[k];
    if (v === null && (k === 'logo_url' || k === 'description')) continue;
    if (kind === 'bool' && typeof v !== 'boolean') errs[k] = ['Boolean'];
    else if (kind === 'int' && (typeof v !== 'number' || !Number.isInteger(v))) errs[k] = ['Integer'];
    else if (kind === 'num' && typeof v !== 'number') errs[k] = ['Number'];
    else if (kind === 'text' && (typeof v !== 'string' || v.length > 10000)) errs[k] = ['String'];
  }
  if (Object.keys(errs).length) throw new ApiError(errs);
}

export const onRequest: PagesFunction<Env, 'path'> = async ({ request, env, params }) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const userId = await apiKeyUser(env, request);
  if (!userId) {
    const has = request.headers.get('authorization') || request.headers.get('x-api-key');
    return reply({ error: has ? 'Invalid or revoked API key' : 'Missing API key. Send "Authorization: Bearer <key>"' }, 401);
  }
  const seg = ([] as string[]).concat(params.path || []);
  const method = request.method.toUpperCase();
  const url = new URL(request.url);
  const origin = PUBLIC_ORIGIN(request);
  const db = env.DB;
  const body = async (): Promise<Record<string, unknown>> => {
    try {
      const b = await request.json();
      return b && typeof b === 'object' ? (b as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  };

  try {
    if (seg[0] === 'media' && seg.length === 1 && method === 'GET') {
      const limit = Number(url.searchParams.get('limit') ?? 50) || 50;
      return reply({ media: await listMedia(db, userId, url.searchParams.get('type'), limit, MEDIA_COLS) });
    }

    if (seg[0] === 'slides' && seg[1]) {
      const id = seg[1];
      const item = isUuid(id) ? await db.prepare('SELECT id, user_id FROM playlist_items WHERE id = ?').bind(id).first<{ user_id: string }>() : null;
      if (!item || item.user_id !== userId) return reply({ error: 'Slide not found' }, 404);
      if (method === 'DELETE') {
        await db.prepare('DELETE FROM playlist_items WHERE id = ?').bind(id).run();
        return reply({ ok: true });
      }
      if (method === 'PATCH') {
        const patch = parseSlide(await body(), true);
        if (!Object.keys(patch).length) return reply({ error: 'No updatable fields provided' }, 400);
        return reply({ slide: await updateRow(db, 'playlist_items', id, patch) });
      }
      return reply({ error: 'Method not allowed' }, 405);
    }

    if (seg[0] === 'screens') {
      if (seg.length === 1 && method === 'GET') {
        const { results } = await db.prepare('SELECT * FROM channels WHERE user_id = ? ORDER BY created_at DESC').bind(userId).all();
        const screens = results.map((c) => {
          const d = decodeRow('channels', c as Record<string, unknown>);
          return { ...d, player_url: playerUrl(origin, String(d.slug)) };
        });
        return reply({ screens });
      }
      if (seg.length === 1 && method === 'POST') {
        const input = await body();
        const name = typeof input.name === 'string' ? input.name.trim() : '';
        if (!name) return reply({ error: 'name is required' }, 400);
        const slug = slugify(String(input.slug ?? name));
        if (!slug) return reply({ error: 'slug is empty' }, 400);
        const fields = pickChannelFields(input);
        checkChannelPatch(fields);
        if (await db.prepare('SELECT 1 FROM channels WHERE slug = ?').bind(slug).first()) {
          return reply({ error: 'duplicate key value violates unique constraint "channels_slug_key"' }, 400);
        }
        const screen = await insertRow(db, 'channels', { ...fields, name, slug, user_id: userId });
        await insertRow(db, 'player_configs', { channel_id: screen.id });
        return reply({ screen }, 201);
      }

      const slug = seg[1];
      if (!slug) return reply({ error: 'Not found' }, 404);
      const channel = await findChannel(db, userId, slug);
      if (!channel) return reply({ error: `No screen with slug "${slug}"` }, 404);

      if (seg.length === 2) {
        if (method === 'GET') {
          return reply({ screen: { ...channel, player_url: playerUrl(origin, slug) }, slides: await listSlides(db, String(channel.id)) });
        }
        if (method === 'PATCH') {
          const patch = pickChannelFields(await body());
          if (!Object.keys(patch).length) return reply({ error: 'No updatable fields provided' }, 400);
          checkChannelPatch(patch);
          if (typeof patch.slug === 'string') patch.slug = slugify(patch.slug);
          return reply({ screen: await updateRow(db, 'channels', String(channel.id), patch) });
        }
        if (method === 'DELETE') {
          await db.prepare('DELETE FROM channels WHERE id = ?').bind(channel.id).run();
          return reply({ ok: true });
        }
        return reply({ error: 'Method not allowed' }, 405);
      }

      if (seg[2] === 'slides' && seg.length === 3) {
        if (method === 'GET') return reply({ slides: await listSlides(db, String(channel.id)) });
        if (method === 'POST') {
          const slide = parseSlide(await body(), false);
          return reply({ slide: await appendSlide(db, userId, channel, slide) }, 201);
        }
        return reply({ error: 'Method not allowed' }, 405);
      }

      if (seg[2] === 'slides' && seg[3] === 'reorder' && seg.length === 4 && method === 'POST') {
        const ids = (await body()).ids;
        if (!Array.isArray(ids) || ids.length < 1 || ids.length > 500 || !ids.every(isUuid)) {
          return reply({ error: { ids: ['Array of 1 to 500 slide uuids'] } }, 400);
        }
        await db.batch(
          ids.map((id, i) => db.prepare('UPDATE playlist_items SET order_index = ? WHERE id = ? AND channel_id = ?').bind(i, id, channel.id)),
        );
        return reply({ ok: true, count: ids.length });
      }
    }

    return reply({ error: 'Not found', path: '/' + seg.join('/') }, 404);
  } catch (e) {
    if (e instanceof ApiError) return reply({ error: e.detail }, e.status);
    const msg = e instanceof Error ? e.message : String(e);
    if (/FOREIGN KEY|NOT NULL|UNIQUE/i.test(msg)) return reply({ error: msg.replace(/^.*?:\s*/, '') }, 400);
    console.error('api error', msg);
    return reply({ error: 'Unexpected error' }, 500);
  }
};
