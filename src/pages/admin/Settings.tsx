/**
 * Settings.tsx — Global settings page at /admin/settings.
 *
 * Currently manages:
 * - Account info display (email, user ID)
 * - Per-channel auto-reload interval (stored in player_configs.config_json)
 *
 * NOTE: Auto-reload is also configurable per-screen in ScreenAdmin.tsx.
 * This page provides a global overview across all channels.
 *
 * TODO: Consider adding global defaults (default duration, default
 * transition style) that new channels inherit.
 */
import { useEffect, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import { Settings, RefreshCw, Trash2 } from 'lucide-react';
import ApiKeysCard from '@/components/admin/ApiKeysCard';

const RELOAD_OPTIONS = [
  { label: 'Off', value: '0' },
  { label: '1 hour', value: String(3600000) },
  { label: '3 hours', value: String(10800000) },
  { label: '6 hours', value: String(21600000) },
  { label: '12 hours', value: String(43200000) },
];

interface ChannelConfig {
  channelId: string;
  channelName: string;
  configId: string | null;
  autoReloadInterval: number;
}

export default function SettingsPage() {
  const { user } = useAuth();
  const [channelConfigs, setChannelConfigs] = useState<ChannelConfig[]>([]);

  useEffect(() => {
    if (!user) return;
    const load = async () => {
      const { data: channels } = await supabase.from('channels').select('id, name').eq('user_id', user.id);
      if (!channels) return;

      const configs: ChannelConfig[] = [];
      for (const ch of channels) {
        const { data: pc } = await supabase.from('player_configs').select('id, config_json').eq('channel_id', ch.id).maybeSingle();
        const cfg = pc?.config_json as any;
        configs.push({
          channelId: ch.id,
          channelName: ch.name,
          configId: pc?.id || null,
          autoReloadInterval: cfg?.autoReloadInterval || 0,
        });
      }
      setChannelConfigs(configs);
    };
    load();
  }, [user]);

  const updateReload = async (index: number, value: string) => {
    const cc = channelConfigs[index];
    const newInterval = parseInt(value);
    const newConfig = { autoReloadInterval: newInterval, kioskMode: true, showCursor: false };

    if (cc.configId) {
      await supabase.from('player_configs').update({ config_json: newConfig as any }).eq('id', cc.configId);
    } else {
      await supabase.from('player_configs').insert({ channel_id: cc.channelId, config_json: newConfig as any });
    }

    const updated = [...channelConfigs];
    updated[index] = { ...cc, autoReloadInterval: newInterval };
    setChannelConfigs(updated);
    toast.success('Auto-reload updated');
  };

  /** Wipe browser-side caches (screenshots, service workers, player overrides). */
  const clearCaches = async () => {
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
      }
      if ('caches' in window) {
        const names = await caches.keys();
        await Promise.all(names.map((n) => caches.delete(n).catch(() => false)));
      }
      const keys: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('vibetv')) keys.push(k);
      }
      keys.forEach((k) => localStorage.removeItem(k));
      toast.success('Cache cleared — reloading');
      setTimeout(() => window.location.reload(), 600);
    } catch {
      toast.error('Could not clear all caches');
    }
  };



  return (
    <div className="space-y-6 animate-fade-in max-w-2xl">
      <div>
        <h1 className="text-2xl font-bold">Settings</h1>
        <p className="text-muted-foreground text-sm mt-1">Global player and account settings</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Settings className="w-4 h-4 text-primary" />
            Account
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">Email</Label>
            <p className="text-sm font-mono">{user?.email}</p>
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">User ID</Label>
            <p className="text-sm font-mono text-muted-foreground">{user?.id}</p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <RefreshCw className="w-4 h-4 text-primary" />
            Auto Reload (per channel)
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {channelConfigs.length === 0 ? (
            <p className="text-sm text-muted-foreground">No channels yet.</p>
          ) : (
            channelConfigs.map((cc, i) => (
              <div key={cc.channelId} className="flex items-center justify-between gap-4">
                <Label className="text-sm">{cc.channelName}</Label>
                <Select value={String(cc.autoReloadInterval)} onValueChange={(v) => updateReload(i, v)}>
                  <SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {RELOAD_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Trash2 className="w-4 h-4 text-primary" />
            Cache
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Clears cached website screenshots, service workers and stored player overrides.
            On a TV, open the player URL with <code className="font-mono">?clearcache=1</code>.
          </p>
          <Button variant="outline" size="sm" onClick={clearCaches}>
            Clear cached pages &amp; reload
          </Button>
        </CardContent>
      </Card>

      <ApiKeysCard />
    </div>
  );
}
