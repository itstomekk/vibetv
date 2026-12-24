import { json, readSession, crossSite, type Env } from '../../../server/lib';

// Uploads for the "media" bucket (R2 is not enabled, so new files live in D1 as BLOBs).
//   PUT  /api/storage/media/<user_id>/<name>   raw body, Content-Type, optional x-upsert: true -> { path }
//   POST /api/storage/media/remove              { paths: [...] } -> { removed }
// Files are served by GET /api/files/<path>. Cap: 1.5 MB per file (the browser downscales images first).
const MAX_UPLOAD = 1.5 * 1024 * 1024;
const PATH_RE = /^[0-9a-f-]{36}\/[A-Za-z0-9._\-/]{1,200}$/;

export const onRequest: PagesFunction<Env, 'path'> = async ({ request, env, params }) => {
  const parts = ([] as string[]).concat(params.path || []);
  const bucket = parts.shift();
  if (bucket !== 'media') return json({ error: 'Unknown bucket' }, 404);
  const session = await readSession(request, env);
  if (!session) return json({ error: 'Login required' }, 401);
  const method = request.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD' && crossSite(request)) return json({ error: 'Cross-site write refused' }, 403);

  if (method === 'POST' && parts.length === 1 && parts[0] === 'remove') {
    let paths: unknown;
    try {
      paths = ((await request.json()) as { paths?: unknown }).paths;
    } catch {
      return json({ error: 'invalid_json' }, 400);
    }
    if (!Array.isArray(paths) || paths.length > 100 || !paths.every((p) => typeof p === 'string')) {
      return json({ error: 'paths must be an array of strings' }, 400);
    }
    let removed = 0;
    for (const p of paths as string[]) {
      const r = await env.DB.prepare('DELETE FROM files WHERE path = ? AND user_id = ?').bind(p, session.uid).run();
      removed += r.meta.changes ?? 0;
    }
    // Files migrated from Lovable live in the static /media/ folder and are not deleted here.
    return json({ removed });
  }

  if (method === 'PUT' || method === 'POST') {
    const path = parts.join('/');
    if (!PATH_RE.test(path) || path.includes('..')) return json({ error: 'Invalid path' }, 400);
    if (!path.startsWith(`${session.uid}/`)) return json({ error: 'You can only upload into your own folder' }, 403);
    const declared = Number(request.headers.get('content-length') || 0);
    if (declared > MAX_UPLOAD) return json({ error: 'File too large (max 1.5 MB without R2 storage)', code: 'too_large' }, 413);
    const data = await request.arrayBuffer();
    if (data.byteLength > MAX_UPLOAD) return json({ error: 'File too large (max 1.5 MB without R2 storage)', code: 'too_large' }, 413);
    if (data.byteLength === 0) return json({ error: 'Empty file' }, 400);
    const type = (request.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim().slice(0, 100);
    if (!/^(image|video)\//.test(type) || type.toLowerCase() === 'image/svg+xml') return json({ error: 'Only non-SVG images and videos are accepted' }, 415);
    const upsert = request.headers.get('x-upsert') === 'true';
    const sql = upsert
      ? `INSERT INTO files (path, user_id, content_type, size, data) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(path) DO UPDATE SET content_type = excluded.content_type, size = excluded.size, data = excluded.data
         WHERE files.user_id = excluded.user_id`
      : 'INSERT INTO files (path, user_id, content_type, size, data) VALUES (?, ?, ?, ?, ?)';
    try {
      await env.DB.prepare(sql).bind(path, session.uid, type, data.byteLength, data).run();
    } catch (e) {
      if (/UNIQUE/i.test(String(e))) return json({ error: 'The resource already exists' }, 409);
      throw e;
    }
    return json({ path, size: data.byteLength }, 201);
  }

  return json({ error: 'Method not allowed' }, 405);
};
