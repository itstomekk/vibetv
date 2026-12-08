import { describe, it, expect, vi, afterEach } from 'vitest';
import { supabase } from '@/integrations/supabase/client';

function mockFetch(payload: unknown, status = 200) {
  const fn = vi.fn(async (_url: string, init?: RequestInit) => ({
    status,
    ok: status < 400,
    json: async () => payload,
    _body: init?.body,
  }));
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => vi.unstubAllGlobals());

describe('supabase-compatible client', () => {
  it('sends select with filters, order and limit to /api/db', async () => {
    const f = mockFetch({ data: [{ id: 1 }], error: null, count: null });
    const { data, error } = await supabase.from('playlist_items').select('*').eq('channel_id', 'c1').eq('enabled', true).order('order_index').limit(5);
    expect(error).toBeNull();
    expect(data).toEqual([{ id: 1 }]);
    const [url, init] = f.mock.calls[0];
    expect(url).toBe('/api/db');
    const body = JSON.parse(String(init!.body));
    expect(body).toMatchObject({
      table: 'playlist_items',
      action: 'select',
      columns: '*',
      filters: [{ col: 'channel_id', op: 'eq', val: 'c1' }, { col: 'enabled', op: 'eq', val: true }],
      order: [{ col: 'order_index', asc: true }],
      limit: 5,
    });
  });

  it('single() unwraps one row and errors on zero rows; maybeSingle() returns null', async () => {
    mockFetch({ data: [{ id: 'a' }], error: null });
    expect((await supabase.from('channels').select('*').eq('slug', 'x').single()).data).toEqual({ id: 'a' });
    mockFetch({ data: [], error: null });
    const none = await supabase.from('channels').select('*').eq('slug', 'x').single();
    expect(none.data).toBeNull();
    expect(none.error?.code).toBe('PGRST116');
    mockFetch({ data: [], error: null });
    const maybe = await supabase.from('channels').select('*').eq('slug', 'x').maybeSingle();
    expect(maybe.data).toBeNull();
    expect(maybe.error).toBeNull();
  });

  it('insert().select().single() asks the server to return the row', async () => {
    const f = mockFetch({ data: [{ id: 'new' }], error: null });
    const { data } = await supabase.from('channels').insert({ name: 'n', slug: 's' }).select('id').single();
    expect(data).toEqual({ id: 'new' });
    const body = JSON.parse(String(f.mock.calls[0][1]!.body));
    expect(body).toMatchObject({ action: 'insert', returning: 'id', values: { name: 'n', slug: 's' } });
  });

  it('surfaces server errors as { error }', async () => {
    mockFetch({ data: null, error: { message: 'Login required', code: 'unauthorized' } }, 401);
    const { data, error } = await supabase.from('channels').delete().eq('id', 'x');
    expect(data).toBeNull();
    expect(error?.message).toBe('Login required');
  });

  it('refuses video uploads over 1.5 MB without calling the server', async () => {
    const f = mockFetch({});
    const big = new Blob([new Uint8Array(1.6 * 1024 * 1024)], { type: 'video/mp4' });
    const { error } = await supabase.storage.from('media').upload('u/x.mp4', big);
    expect(error?.message).toMatch(/R2/);
    expect(f).not.toHaveBeenCalled();
  });
});
