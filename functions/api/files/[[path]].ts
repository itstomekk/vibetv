import type { Env } from '../../../server/lib';

// GET /api/files/<path>: serves files uploaded after the migration (D1 BLOBs), with Range support for <video>.
export const onRequestGet: PagesFunction<Env, 'path'> = async ({ request, env, params }) => {
  const path = ([] as string[]).concat(params.path || []).join('/');
  const row = await env.DB.prepare('SELECT content_type, size, data FROM files WHERE path = ?')
    .bind(path)
    .first<{ content_type: string; size: number; data: ArrayBuffer | number[] }>();
  if (!row) return new Response('Not found', { status: 404 });
  const bytes = row.data instanceof ArrayBuffer ? new Uint8Array(row.data) : new Uint8Array(row.data);
  const headers: Record<string, string> = {
    'content-type': row.content_type,
    'cache-control': 'public, max-age=86400',
    'accept-ranges': 'bytes',
    'access-control-allow-origin': '*',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "sandbox; default-src 'none'",
    'cross-origin-resource-policy': 'cross-origin',
  };
  const range = request.headers.get('range');
  const m = range && range.match(/^bytes=(\d*)-(\d*)$/);
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : bytes.length - Number(m[2]);
    let end = m[1] && m[2] ? Number(m[2]) : bytes.length - 1;
    start = Math.max(0, start);
    end = Math.min(end, bytes.length - 1);
    if (start > end) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${bytes.length}` } });
    return new Response(bytes.slice(start, end + 1), {
      status: 206,
      headers: { ...headers, 'content-range': `bytes ${start}-${end}/${bytes.length}` },
    });
  }
  return new Response(bytes, { headers });
};
