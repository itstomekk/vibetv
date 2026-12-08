/**
 * client.ts — small Supabase-compatible client for the Cloudflare Pages + D1 backend.
 *
 * VibeTV moved off Lovable Cloud (Supabase). The pages keep calling
 * `supabase.from(table).select().eq().order()...`, `supabase.storage.from('media')...` and
 * `supabase.auth...`; this file turns those calls into requests to the Pages Functions:
 *   POST /api/db            table reads/writes (row rules enforced on the server)
 *   PUT  /api/storage/...   uploads (stored in D1, served from /api/files/...)
 *   /api/auth/*             magic-link / admin-password login with an HttpOnly session cookie
 * Only the query features the app uses are implemented: eq filters, order, limit, single,
 * maybeSingle, count/head, insert/update/delete with .select() returning, and one-level embeds.
 */

type Row = Record<string, any>;
export interface PgError {
  message: string;
  code?: string;
}
export interface Result<T = any> {
  data: T;
  error: PgError | null;
  count?: number | null;
}

async function post(url: string, body: unknown): Promise<{ status: number; json: any }> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    let json: any = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    return { status: res.status, json };
  } catch (e) {
    return { status: 0, json: { error: { message: e instanceof Error ? e.message : 'Network error' } } };
  }
}

type Action = 'select' | 'insert' | 'update' | 'delete';

class QueryBuilder<T = any> implements PromiseLike<Result<T>> {
  private action: Action = 'select';
  private columns: string | undefined;
  private filters: { col: string; op: 'eq' | 'is'; val: unknown }[] = [];
  private orders: { col: string; asc: boolean }[] = [];
  private limitN: number | undefined;
  private values: Row | Row[] | undefined;
  private returning: string | null = null;
  private countMode = false;
  private head = false;
  private mode: 'many' | 'single' | 'maybeSingle' = 'many';

  constructor(private table: string) {}

  select(columns = '*', opts?: { count?: 'exact' | 'planned' | 'estimated'; head?: boolean }): QueryBuilder<T> {
    if (this.action === 'select') {
      this.columns = columns;
      this.countMode = !!opts?.count;
      this.head = !!opts?.head;
    } else {
      this.returning = columns;
    }
    return this;
  }
  insert(values: Row | Row[]): QueryBuilder<T> {
    this.action = 'insert';
    this.values = values;
    return this;
  }
  update(values: Row): QueryBuilder<T> {
    this.action = 'update';
    this.values = values;
    return this;
  }
  delete(): QueryBuilder<T> {
    this.action = 'delete';
    return this;
  }
  eq(col: string, val: unknown): QueryBuilder<T> {
    this.filters.push({ col, op: 'eq', val });
    return this;
  }
  is(col: string, val: null): QueryBuilder<T> {
    this.filters.push({ col, op: 'is', val });
    return this;
  }
  order(col: string, opts?: { ascending?: boolean }): QueryBuilder<T> {
    this.orders.push({ col, asc: opts?.ascending !== false });
    return this;
  }
  limit(n: number): QueryBuilder<T> {
    this.limitN = n;
    return this;
  }
  single(): QueryBuilder<T> {
    this.mode = 'single';
    return this;
  }
  maybeSingle(): QueryBuilder<T> {
    this.mode = 'maybeSingle';
    return this;
  }

  private async run(): Promise<Result<T>> {
    if (this.mode !== 'many' && this.action !== 'select' && this.returning === null) this.returning = '*';
    const { status, json } = await post('/api/db', {
      table: this.table,
      action: this.action,
      columns: this.columns,
      filters: this.filters,
      order: this.orders,
      limit: this.limitN,
      values: this.values,
      returning: this.returning,
      count: this.countMode,
      head: this.head,
    });
    if (!json || status >= 400 || status === 0 || json.error) {
      const err = (json && json.error) || { message: `HTTP ${status}` };
      return { data: null as T, error: { message: err.message || String(err), code: err.code }, count: null };
    }
    let data = json.data;
    if (this.mode !== 'many' && Array.isArray(data)) {
      if (data.length === 1) data = data[0];
      else if (data.length === 0 && this.mode === 'maybeSingle') data = null;
      else {
        return {
          data: null as T,
          error: { message: `JSON object requested, multiple (or no) rows returned (${data.length})`, code: 'PGRST116' },
          count: json.count,
        };
      }
    }
    return { data: data as T, error: null, count: json.count };
  }

  then<R1 = Result<T>, R2 = never>(
    onfulfilled?: ((value: Result<T>) => R1 | PromiseLike<R1>) | null,
    onrejected?: ((reason: any) => R2 | PromiseLike<R2>) | null,
  ): Promise<R1 | R2> {
    return this.run().then(onfulfilled, onrejected);
  }
}

// ---- storage (bucket "media") ---------------------------------------------------
const MAX_UPLOAD = 1.5 * 1024 * 1024;

/** Re-encode an image as JPEG until it fits under the upload cap (no R2 on this host). */
async function shrinkImage(file: Blob): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Image decode failed'));
      i.src = url;
    });
    let maxSide = 1920;
    let quality = 0.85;
    for (let attempt = 0; attempt < 8; attempt++) {
      const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', quality));
      if (blob && blob.size <= MAX_UPLOAD) return blob;
      if (quality > 0.6) quality -= 0.1;
      else maxSide = Math.round(maxSide * 0.8);
    }
    throw new Error('Could not shrink the image under 1.5 MB');
  } finally {
    URL.revokeObjectURL(url);
  }
}

const storageBucket = (bucket: string) => ({
  async upload(path: string, file: Blob, opts?: { contentType?: string; upsert?: boolean }) {
    let body: Blob = file;
    let type = opts?.contentType || file.type || 'application/octet-stream';
    if (body.size > MAX_UPLOAD) {
      if (type.startsWith('image/') && type !== 'image/gif') {
        try {
          body = await shrinkImage(file);
          type = 'image/jpeg';
        } catch (e) {
          return { data: null, error: { message: e instanceof Error ? e.message : 'Image too large' } };
        }
      } else {
        return {
          data: null,
          error: { message: 'File too large: uploads over 1.5 MB (videos) need R2 storage, which is not enabled yet. Add it as a URL instead.' },
        };
      }
    }
    try {
      const res = await fetch(`/api/storage/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`, {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'content-type': type, ...(opts?.upsert ? { 'x-upsert': 'true' } : {}) },
        body,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) return { data: null, error: { message: json.error || `Upload failed (${res.status})` } };
      return { data: { path, fullPath: `${bucket}/${path}` }, error: null };
    } catch (e) {
      return { data: null, error: { message: e instanceof Error ? e.message : 'Upload failed' } };
    }
  },
  getPublicUrl(path: string) {
    return { data: { publicUrl: `${window.location.origin}/api/files/${path}` } };
  },
  async remove(paths: string[]) {
    const { status, json } = await post(`/api/storage/${bucket}/remove`, { paths });
    if (status >= 400 || status === 0) return { data: null, error: { message: json?.error || `HTTP ${status}` } };
    return { data: json, error: null };
  },
});

// ---- auth ----------------------------------------------------------------------
export interface AuthUser {
  id: string;
  email: string;
}
export interface AuthSession {
  user: AuthUser;
}
type AuthListener = (event: string, session: AuthSession | null) => void;
const listeners = new Set<AuthListener>();
let current: AuthSession | null = null;
let emailEnabled = false;

const emit = (event: string) => listeners.forEach((l) => l(event, current));

const auth = {
  async getSession(): Promise<{ data: { session: AuthSession | null }; error: PgError | null }> {
    try {
      const res = await fetch('/api/auth/me', { credentials: 'same-origin' });
      const json = await res.json();
      current = json.user ? { user: json.user } : null;
      emailEnabled = !!json.email_enabled;
      return { data: { session: current }, error: null };
    } catch (e) {
      return { data: { session: null }, error: { message: e instanceof Error ? e.message : 'Network error' } };
    }
  },
  onAuthStateChange(cb: AuthListener) {
    listeners.add(cb);
    return { data: { subscription: { unsubscribe: () => listeners.delete(cb) } } };
  },
  /** Emails a one-time login link (only to known VibeTV accounts; the reply is the same either way). */
  async signInWithOtp({ email }: { email: string }) {
    const { status, json } = await post('/api/auth/request', { email });
    if (status >= 400 || status === 0) {
      return { error: { message: json?.error === 'invalid_email' ? 'Enter a valid email' : json?.error || `HTTP ${status}` } };
    }
    return { error: null };
  },
  /** Admin password login (ADMIN_PASSWORD secret). */
  async signInWithPassword({ password }: { email?: string; password: string }) {
    const { status, json } = await post('/api/auth/password', { password });
    if (status >= 400 || status === 0 || !json?.user) return { data: null, error: { message: json?.error || `HTTP ${status}` } };
    current = { user: json.user };
    emit('SIGNED_IN');
    return { data: { session: current, user: json.user }, error: null };
  },
  async signOut() {
    await post('/api/auth/logout', {});
    current = null;
    emit('SIGNED_OUT');
    return { error: null };
  },
  emailLoginEnabled: () => emailEnabled,
};

export const supabase = {
  from: <T = any>(table: string) => new QueryBuilder<T>(table),
  storage: { from: storageBucket },
  auth,
};
