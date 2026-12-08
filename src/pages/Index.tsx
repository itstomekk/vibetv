/**
 * Index.tsx — Homepage showing all screens as live preview cards.
 *
 * PERFORMANCE WARNING: Each screen card embeds an iframe of the full
 * Player page. With many screens, this loads N full players simultaneously
 * (each with their own Supabase queries, timers, iframes-within-iframes).
 * → TODO: Use static thumbnails or a lightweight preview component
 *   instead of full player iframes. Add IntersectionObserver for lazy loading.
 *
 * NOTE: PUBLISHED_ORIGIN is duplicated from ScreenAdmin.tsx.
 * → Move to src/lib/config.ts.
 */
import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Tv, Settings, Play, Monitor } from 'lucide-react';
import { Link } from 'react-router-dom';

import { PUBLISHED_ORIGIN } from '@/lib/config';

interface ScreenInfo {
  id: string;
  name: string;
  slug: string;
  description: string | null;
}

export default function Index() {
  const [screens, setScreens] = useState<ScreenInfo[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const load = async () => {
      const { data: channels } = await supabase
        .from('channels')
        .select('id, name, slug, description')
        .order('created_at', { ascending: false });
      setScreens((channels as ScreenInfo[]) || []);
      setLoading(false);
    };
    load();
  }, []);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="w-3 h-3 rounded-full bg-primary live-pulse" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background relative overflow-hidden">
      {/* Subtle grid overlay */}
      <div className="absolute inset-0 opacity-[0.02]" style={{
        backgroundImage: 'linear-gradient(hsl(200 85% 55%) 1px, transparent 1px), linear-gradient(90deg, hsl(200 85% 55%) 1px, transparent 1px)',
        backgroundSize: '60px 60px',
      }} />

      <div className="relative z-10 p-6 md:p-10">
        {/* Header bar */}
        <div className="flex items-center justify-between mb-8">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-primary/10 border border-primary/30 flex items-center justify-center border-glow">
              <Tv className="w-5 h-5 text-primary" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight">
                <span className="text-primary text-glow">Vibe</span><span className="text-foreground">TV</span>
              </h1>
              <p className="text-[10px] text-muted-foreground font-mono uppercase tracking-widest">Control Center</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="status-led bg-green-400 text-green-400" />
            <span className="text-[10px] font-mono text-muted-foreground uppercase">System Online</span>
          </div>
        </div>

        {screens.length === 0 ? (
          <div className="flex items-center justify-center h-[60vh]">
            <div className="text-center">
              <Monitor className="w-16 h-16 mx-auto text-muted-foreground/20 mb-4" />
              <p className="text-muted-foreground font-mono text-sm">No displays configured</p>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {screens.map((s) => (
              <div key={s.id} className="monitor-frame group hover:border-primary/30 transition-all duration-300">
                {/* Monitor header */}
                <div className="flex items-center justify-between px-3 py-2 border-b border-border">
                  <div className="flex items-center gap-2">
                    <div className="status-led bg-green-400 text-green-400" />
                    <span className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">DISPLAY</span>
                  </div>
                  <span className="text-[10px] font-mono text-muted-foreground">/s/{s.slug}</span>
                </div>

                {/* Monitor screen - live preview */}
                <div className="p-2">
                  <div className="monitor-screen relative overflow-hidden" style={{ aspectRatio: '16/9' }}>
                    <iframe
                      src={`/s/${s.slug}`}
                      className="absolute inset-0 w-full h-full border-0 pointer-events-none"
                      title={s.name}
                      loading="lazy"
                    />
                    <div className="scanlines absolute inset-0 pointer-events-none" />
                  </div>
                </div>

                {/* Monitor footer */}
                <div className="px-3 py-2.5 border-t border-border">
                  <h3 className="font-semibold text-sm mb-2 truncate">{s.name}</h3>
                  <div className="flex items-center gap-2">
                    <Link to={`/s/${s.slug}/admin`} className="flex-1">
                      <Button variant="outline" size="sm" className="w-full text-xs gap-1.5 hover:border-primary/40 hover:text-primary">
                        <Settings className="w-3 h-3" /> Control
                      </Button>
                    </Link>
                    <a href={`${PUBLISHED_ORIGIN}/s/${s.slug}`} target="_blank" rel="noopener noreferrer">
                      <Button variant="outline" size="sm" className="text-xs gap-1.5 hover:border-green-400/40 hover:text-green-400">
                        <Play className="w-3 h-3" /> TV
                      </Button>
                    </a>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
