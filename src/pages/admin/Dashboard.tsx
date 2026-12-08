/**
 * Dashboard.tsx — Super-admin overview page at /admin.
 *
 * Shows aggregate stats (screen count, media count) and a quick-access
 * list of all screens owned by the current user. Each screen links to
 * the per-channel Control Room (/s/:slug/admin).
 *
 * NOTE: This is the "super admin" dashboard, distinct from the per-screen
 * ScreenAdmin.tsx. Both share full control — ScreenAdmin is the primary
 * editing interface, this page is for overview and navigation.
 */
import { useEffect, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { Link } from 'react-router-dom';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Monitor, Image, Play, Plus, Copy } from 'lucide-react';
import { toast } from 'sonner';

import { PUBLISHED_ORIGIN } from '@/lib/config';

interface ScreenInfo {
  id: string;
  name: string;
  slug: string;
}

export default function Dashboard() {
  const { user } = useAuth();
  const [stats, setStats] = useState({ screens: 0, media: 0 });
  const [screens, setScreens] = useState<ScreenInfo[]>([]);

  useEffect(() => {
    if (!user) return;
    const fetchAll = async () => {
      const [ch, md] = await Promise.all([
        supabase.from('channels').select('id, name, slug').eq('user_id', user.id).order('created_at', { ascending: false }),
        supabase.from('media').select('id', { count: 'exact', head: true }).eq('user_id', user.id),
      ]);
      setStats({ screens: ch.data?.length || 0, media: md.count || 0 });
      setScreens((ch.data as ScreenInfo[]) || []);
    };
    fetchAll();
  }, [user]);

  const tvUrl = (s: ScreenInfo) => `${PUBLISHED_ORIGIN}/s/${s.slug}`;

  const statCards = [
    { label: 'Screens', value: stats.screens, icon: Monitor, href: '/admin/channels', color: 'text-primary' },
    { label: 'Media Files', value: stats.media, icon: Image, href: '/admin/media', color: 'text-accent' },
  ];

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Dashboard</h1>
          <p className="text-muted-foreground text-sm mt-1">Manage your display screens</p>
        </div>
        <Link to="/admin/channels">
          <Button><Plus className="w-4 h-4 mr-2" /> New Screen</Button>
        </Link>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {statCards.map((s) => (
          <Link key={s.label} to={s.href}>
            <Card className="hover:border-primary/30 transition-colors cursor-pointer">
              <CardContent className="p-5">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">{s.label}</p>
                    <p className="text-3xl font-bold font-mono mt-1">{s.value}</p>
                  </div>
                  <s.icon className={`w-8 h-8 ${s.color} opacity-60`} />
                </div>
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>

      <div>
        <h2 className="text-lg font-semibold mb-3">Your Screens</h2>
        {screens.length === 0 ? (
          <Card>
            <CardContent className="py-12 text-center text-muted-foreground">
              <Monitor className="w-12 h-12 mx-auto opacity-30 mb-4" />
              <p>No screens yet. Create your first one!</p>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-3">
            {screens.map((s) => (
              <Link key={s.id} to={`/s/${s.slug}/admin`}>
                <Card className="hover:border-primary/20 transition-colors cursor-pointer">
                  <CardContent className="p-4 flex items-center justify-between flex-wrap gap-3">
                    <div className="flex items-center gap-3">
                      <Monitor className="w-5 h-5 text-primary" />
                      <div>
                        <h3 className="font-semibold">{s.name}</h3>
                        <p className="text-xs text-muted-foreground font-mono">/{s.slug}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <a href={tvUrl(s)} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>
                        <Button variant="outline" size="sm"><Play className="w-3.5 h-3.5 mr-1.5" /> Open</Button>
                      </a>
                      <Button variant="outline" size="sm" onClick={(e) => { e.preventDefault(); e.stopPropagation(); navigator.clipboard.writeText(tvUrl(s)); toast.success('Copied!'); }}>
                        <Copy className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
