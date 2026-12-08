import { json, CORS, PUBLIC_ORIGIN, type Env } from '../../server/lib';
import { apiKeyUser, appendSlide, findChannel, listMedia, listSlides, playerUrl, updateRow } from '../../server/api';

/**
 * POST /api/mcp — MCP server (Streamable HTTP, stateless JSON responses) for AI assistants.
 * Port of the Lovable `mcp` edge function. Auth changed from Supabase OAuth to the same API keys as
 * the REST API: send `Authorization: Bearer <key>` (create one in Settings -> API access).
 * Tools: list_screens, get_playlist, add_slide, update_ticker, list_media.
 */
const SERVER = { name: 'vibestream-digital', title: 'VibeStream Digital', version: '0.2.0' };
const INSTRUCTIONS =
  'Tools for VibeTV digital signage. Use `list_screens` to find a screen slug, `get_playlist` to inspect its slides, ' +
  '`add_slide` to append a slide, `update_ticker` to change the scrolling ticker, and `list_media` to browse the uploaded ' +
  'media library. All tools act as the owner of the API key.';
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];

const TOOLS = [
  {
    name: 'list_screens',
    title: 'List screens',
    description: 'List all VibeTV display screens (channels) belonging to the signed-in user, with their public player URLs.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'get_playlist',
    title: 'Get playlist',
    description: "Get the ordered playlist (slides) of one VibeTV screen, identified by its slug.",
    inputSchema: { type: 'object', properties: { slug: { type: 'string', minLength: 1, description: 'Screen slug, e.g. `lobby`.' } }, required: ['slug'] },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'add_slide',
    title: 'Add slide',
    description: "Append a slide to a VibeTV screen's playlist. Use for images, videos, YouTube links or web pages given as a URL.",
    inputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string', minLength: 1, description: 'Screen slug the slide is added to.' },
        title: { type: 'string', minLength: 1, description: 'Slide title shown in the control room.' },
        type: { type: 'string', enum: ['image', 'video', 'youtube', 'website'], description: 'Slide type.' },
        url: { type: 'string', minLength: 1, description: 'Media or page URL for the slide.' },
        duration: { type: 'integer', exclusiveMinimum: 0, description: 'Seconds to display; defaults to the screen default.' },
        notes: { type: 'string', description: 'Optional internal note.' },
      },
      required: ['slug', 'title', 'type', 'url'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'update_ticker',
    title: 'Update ticker text',
    description: 'Set the scrolling ticker text (and optionally enable/disable the ticker) on a VibeTV screen.',
    inputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string', minLength: 1, description: 'Screen slug to update.' },
        text: { type: 'string', description: 'New ticker text.' },
        enabled: { type: 'boolean', description: 'Whether the ticker bar is shown.' },
      },
      required: ['slug', 'text'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'list_media',
    title: 'List media library',
    description: "List media files in the signed-in user's VibeTV library, including TV-safety status and dimensions.",
    inputSchema: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['image', 'video'], description: 'Filter by media type.' },
        limit: { type: 'integer', exclusiveMinimum: 0, description: 'Maximum number of items to return (default 50).' },
      },
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
];

type Args = Record<string, unknown>;
const text = (t: string, structured?: unknown, isError = false) => ({
  content: [{ type: 'text', text: t }],
  ...(structured !== undefined ? { structuredContent: structured } : {}),
  ...(isError ? { isError: true } : {}),
});
const fail = (t: string) => text(t, undefined, true);
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

async function callTool(env: Env, userId: string, origin: string, name: string, a: Args) {
  const db = env.DB;
  switch (name) {
    case 'list_screens': {
      const { results } = await db
        .prepare('SELECT id, name, slug, description, default_duration, ticker_text, updated_at FROM channels WHERE user_id = ? ORDER BY created_at DESC')
        .bind(userId)
        .all<Record<string, unknown>>();
      const screens = results.map((c) => ({ ...c, player_url: playerUrl(origin, String(c.slug)) }));
      return text(JSON.stringify(screens, null, 2), { screens });
    }
    case 'get_playlist': {
      const slug = str(a.slug);
      if (!slug) return fail('slug is required');
      const ch = await findChannel(db, userId, slug);
      if (!ch) return fail(`No screen found with slug "${slug}".`);
      const slides = await listSlides(db, String(ch.id), 'id, title, type, url, duration, enabled, order_index, notes');
      const result = { screen: { id: ch.id, name: ch.name, slug: ch.slug }, slides };
      return text(JSON.stringify(result, null, 2), result);
    }
    case 'add_slide': {
      const slug = str(a.slug), title = str(a.title), url = str(a.url), type = str(a.type);
      if (!slug || !title || !url) return fail('slug, title and url are required');
      if (!['image', 'video', 'youtube', 'website'].includes(type)) return fail('type must be image, video, youtube or website');
      if (a.duration !== undefined && !(Number.isInteger(a.duration) && (a.duration as number) > 0 && (a.duration as number) <= 86400)) {
        return fail('duration must be a positive integer');
      }
      if (title.length > 300 || url.length > 2000) return fail('title or url too long');
      const ch = await findChannel(db, userId, slug);
      if (!ch) return fail(`No screen found with slug "${slug}".`);
      const slide = await appendSlide(db, userId, ch, {
        title, type, url, notes: typeof a.notes === 'string' ? a.notes.trim().slice(0, 2000) : null,
        ...(a.duration !== undefined ? { duration: a.duration } : {}),
      });
      return text(`Added slide "${title}" to ${slug}.`, { slide });
    }
    case 'update_ticker': {
      const slug = str(a.slug);
      if (!slug || typeof a.text !== 'string') return fail('slug and text are required');
      if (a.text.length > 10000) return fail('text too long');
      const ch = await findChannel(db, userId, slug);
      if (!ch) return fail(`No screen found with slug "${slug}".`);
      const patch: Args = { ticker_text: a.text };
      if (typeof a.enabled === 'boolean') patch.ticker_enabled = a.enabled;
      const row = await updateRow(db, 'channels', String(ch.id), patch);
      const screen = { id: row!.id, slug: row!.slug, ticker_text: row!.ticker_text, ticker_enabled: row!.ticker_enabled };
      return text(`Ticker updated on ${slug}.`, { screen });
    }
    case 'list_media': {
      const type = a.type === 'image' || a.type === 'video' ? (a.type as string) : null;
      const media = await listMedia(db, userId, type, Number(a.limit) || 50,
        'id, title, type, url, tv_url, width, height, duration, bitrate, framerate, tv_safe, created_at');
      return text(JSON.stringify(media, null, 2), { media });
    }
  }
  return null;
}

interface Rpc {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

async function handle(env: Env, userId: string, origin: string, msg: Rpc) {
  const isNotification = msg.id === undefined || msg.id === null;
  const ok = (result: unknown) => ({ jsonrpc: '2.0', id: msg.id, result });
  const err = (code: number, message: string) => ({ jsonrpc: '2.0', id: msg.id ?? null, error: { code, message } });
  if (msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return err(-32600, 'Invalid Request');
  if (isNotification) return null;
  switch (msg.method) {
    case 'initialize': {
      const wanted = String(msg.params?.protocolVersion ?? '');
      return ok({
        protocolVersion: PROTOCOLS.includes(wanted) ? wanted : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER,
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({ tools: TOOLS });
    case 'tools/call': {
      const name = String(msg.params?.name ?? '');
      const args = (msg.params?.arguments ?? {}) as Args;
      const res = await callTool(env, userId, origin, name, args && typeof args === 'object' ? args : {});
      if (!res) return err(-32602, `Unknown tool: ${name}`);
      return ok(res);
    }
    default:
      return err(-32601, `Method not found: ${msg.method}`);
  }
}

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST') return json({ error: 'Method not allowed. POST JSON-RPC messages.' }, 405, { ...CORS, allow: 'POST, OPTIONS' });
  const userId = await apiKeyUser(env, request);
  if (!userId) {
    return json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unauthorized: send "Authorization: Bearer <VibeTV API key>"' } }, 401, CORS);
  }
  let payload: Rpc | Rpc[];
  try {
    payload = await request.json();
  } catch {
    return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400, CORS);
  }
  const origin = PUBLIC_ORIGIN(request);
  try {
    if (Array.isArray(payload)) {
      const out = (await Promise.all(payload.map((m) => handle(env, userId, origin, m)))).filter(Boolean);
      return out.length ? json(out, 200, CORS) : new Response(null, { status: 202, headers: CORS });
    }
    const out = await handle(env, userId, origin, payload);
    return out ? json(out, 200, CORS) : new Response(null, { status: 202, headers: CORS });
  } catch (e) {
    console.error('mcp error', e instanceof Error ? e.message : e);
    return json({ jsonrpc: '2.0', id: (payload as Rpc)?.id ?? null, error: { code: -32603, message: 'Internal error' } }, 500, CORS);
  }
};
