/**
 * ApiKeysCard.tsx — create / revoke API keys for the VibeTV REST API.
 *
 * The full key is generated in the browser and shown exactly once; only its
 * sha256 hash is stored, so it can never be read back.
 */
import { useEffect, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import { KeyRound, Copy, Trash2 } from 'lucide-react';

interface ApiKey {
  id: string;
  name: string;
  key_prefix: string;
  is_active: boolean;
  last_used_at: string | null;
  created_at: string;
}

const API_BASE = `${window.location.origin}/api/v1`;

async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function generateKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const hex = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
  return `vtv_${hex}`;
}

export default function ApiKeysCard() {
  const { user } = useAuth();
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [freshKey, setFreshKey] = useState<string | null>(null);

  const load = async () => {
    if (!user) return;
    const { data } = await supabase
      .from('api_keys')
      .select('id, name, key_prefix, is_active, last_used_at, created_at')
      .order('created_at', { ascending: false });
    setKeys((data as ApiKey[]) ?? []);
  };

  useEffect(() => { load(); }, [user]);

  const create = async () => {
    if (!user) return;
    setCreating(true);
    const key = generateKey();
    const { error } = await supabase.from('api_keys').insert({
      user_id: user.id,
      name: name.trim() || 'API key',
      key_prefix: key.slice(0, 12),
      key_hash: await sha256Hex(key),
    });
    setCreating(false);
    if (error) { toast.error(error.message); return; }
    setFreshKey(key);
    setName('');
    load();
  };

  const revoke = async (id: string) => {
    if (!confirm('Revoke this key? Anything using it stops working immediately.')) return;
    await supabase.from('api_keys').delete().eq('id', id);
    toast.success('Key revoked');
    load();
  };

  const copy = (value: string) => {
    navigator.clipboard.writeText(value);
    toast.success('Copied');
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-primary" />
          API access
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1">
          <Label className="text-xs text-muted-foreground">Base URL</Label>
          <div className="flex gap-2">
            <p className="text-xs font-mono truncate flex-1 py-2">{API_BASE}</p>
            <Button variant="outline" size="sm" onClick={() => copy(API_BASE)}>
              <Copy className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>

        <div className="flex gap-2">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Key name (e.g. automation script)"
            className="flex-1"
          />
          <Button onClick={create} disabled={creating}>Create key</Button>
        </div>

        {freshKey && (
          <div className="rounded-lg border border-primary/40 bg-primary/5 p-3 space-y-2">
            <p className="text-xs text-muted-foreground">
              Copy this key now — it is shown only once.
            </p>
            <div className="flex gap-2 items-center">
              <code className="text-xs font-mono break-all flex-1">{freshKey}</code>
              <Button variant="outline" size="sm" onClick={() => copy(freshKey)}>
                <Copy className="w-3.5 h-3.5" />
              </Button>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setFreshKey(null)}>Done</Button>
          </div>
        )}

        {keys.length === 0 ? (
          <p className="text-sm text-muted-foreground">No API keys yet.</p>
        ) : (
          <div className="space-y-2">
            {keys.map((k) => (
              <div key={k.id} className="flex items-center gap-3 rounded-lg border border-border p-3">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">{k.name}</p>
                  <p className="text-xs font-mono text-muted-foreground">
                    {k.key_prefix}…{' · '}
                    {k.last_used_at ? `last used ${new Date(k.last_used_at).toLocaleString()}` : 'never used'}
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="text-destructive hover:text-destructive"
                  onClick={() => revoke(k.id)}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </Button>
              </div>
            ))}
          </div>
        )}

        <div className="rounded-lg bg-muted/40 p-3 space-y-2">
          <p className="text-xs text-muted-foreground">Quick start</p>
          <pre className="text-[11px] font-mono overflow-x-auto whitespace-pre">{`curl -H "Authorization: Bearer vtv_..." \\
  ${API_BASE}/screens

curl -X POST -H "Authorization: Bearer vtv_..." \\
  -H "Content-Type: application/json" \\
  -d '{"title":"Promo","type":"image","url":"https://.../a.jpg","duration":12}' \\
  ${API_BASE}/screens/my-slug/slides

curl -X PATCH -H "Authorization: Bearer vtv_..." \\
  -H "Content-Type: application/json" \\
  -d '{"ticker_text":"Hello TV","ticker_enabled":true}' \\
  ${API_BASE}/screens/my-slug`}</pre>
          <p className="text-[11px] text-muted-foreground">
            Endpoints: <span className="font-mono">GET/POST /screens</span>,{' '}
            <span className="font-mono">GET/PATCH/DELETE /screens/:slug</span>,{' '}
            <span className="font-mono">GET/POST /screens/:slug/slides</span>,{' '}
            <span className="font-mono">POST /screens/:slug/slides/reorder</span>,{' '}
            <span className="font-mono">PATCH/DELETE /slides/:id</span>,{' '}
            <span className="font-mono">GET /media</span>.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
