/**
 * PreviewPlayer.tsx — Player with visible transport controls (prev/pause/next).
 * Used at /s/:slug/preview and embedded in ScreenAdmin's preview iframe.
 *
 * ⚠ OUT OF SYNC with Player.tsx:
 * - Missing: ClockOverlay, ProgressBorder, ticker_mode support,
 *   failedSlideIds handling, synth engine, keyboard shortcuts.
 * - ChannelData interface is a subset of Player.tsx's version.
 * - Anti-sleep IS wired in (see useAntiSleep below) since this route can be
 *   opened directly on a TV, not only inside the admin's preview iframe.
 *
 * TODO: Either keep this intentionally simpler (preview-only) or
 * unify with Player.tsx by adding a `showControls` prop. Currently
 * the admin preview iframe loads the FULL Player (/s/:slug), not this
 * component, so this page is only used via the direct /preview URL.
 */
import { useEffect, useState, useCallback, useRef } from 'react';
import { useParams } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import SlideRenderer from '@/components/player/SlideRenderer';
import TickerOverlay from '@/components/player/TickerOverlay';
import LogoOverlay from '@/components/player/LogoOverlay';
import { useAntiSleep } from '@/components/player/AntiSleep';

interface PlaylistItem {
  id: string;
  type: string;
  title: string;
  url: string | null;
  content: string | null;
  duration: number;
  order_index: number;
  enabled: boolean;
}

interface ChannelData {
  id: string;
  name: string;
  slug: string;
  default_duration: number;
  ticker_enabled: boolean;
  ticker_height: number;
  ticker_bg_color: string;
  ticker_bg_opacity: number;
  ticker_text: string;
  ticker_speed: number;
  ticker_font_family: string;
  logo_enabled: boolean;
  logo_url: string | null;
  logo_max_width: number;
  logo_x: number;
  logo_y: number;
}

export default function PreviewPlayer() {
  const { channelSlug, slug } = useParams();
  const resolvedSlug = slug || channelSlug;

  const [channel, setChannel] = useState<ChannelData | null>(null);
  const [items, setItems] = useState<PlaylistItem[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [displayIndex, setDisplayIndex] = useState(0);
  const [crossfading, setCrossfading] = useState(false);
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState('');
  const timerRef = useRef<ReturnType<typeof setTimeout>>();

  // This route can be opened directly on a TV (not just embedded in the
  // admin preview iframe), so it needs the same idle protection as Player.tsx.
  useAntiSleep(true);

  useEffect(() => {
    const load = async () => {
      if (!resolvedSlug) { setError('Missing channel'); return; }
      const { data: ch } = await supabase.from('channels').select('*').eq('slug', resolvedSlug).single();
      if (!ch) { setError('Channel not found'); return; }
      setChannel(ch as unknown as ChannelData);
      const { data: playlistItems } = await supabase.from('playlist_items')
        .select('*').eq('channel_id', ch.id).eq('enabled', true).order('order_index');
      setItems((playlistItems as PlaylistItem[]) || []);
    };
    load();
  }, [resolvedSlug]);

  const advance = useCallback((dir: 1 | -1 = 1) => {
    if (items.length <= 1) return;
    setCrossfading(true);
    const nextIdx = (activeIndex + dir + items.length) % items.length;
    setDisplayIndex(nextIdx);
    setTimeout(() => {
      setActiveIndex(nextIdx);
      setCrossfading(false);
    }, 1000);
  }, [items.length, activeIndex]);

  useEffect(() => {
    if (paused || items.length === 0 || !channel || crossfading) return;
    const item = items[activeIndex];
    const dur = (item?.duration || channel.default_duration) * 1000;
    timerRef.current = setTimeout(() => advance(1), dur);
    return () => { if (timerRef.current) clearTimeout(timerRef.current); };
  }, [activeIndex, paused, items, channel, advance, crossfading]);

  if (error) {
    return <div className="h-screen flex items-center justify-center bg-background"><p className="text-destructive font-mono">{error}</p></div>;
  }
  if (!channel || items.length === 0) {
    return <div className="h-screen flex items-center justify-center bg-background"><div className="w-3 h-3 bg-primary rounded-full live-pulse" /></div>;
  }

  const currentItem = items[activeIndex];
  const nextItem = crossfading ? items[displayIndex] : items[(activeIndex + 1) % items.length];

  return (
    <div className="h-screen flex flex-col bg-background">
      <div className="flex-1 relative overflow-hidden" style={{ aspectRatio: '16/9' }}>
        <div className="absolute inset-0 z-10">
          <SlideRenderer item={currentItem} />
        </div>
        {items.length > 1 && (
          <div className="absolute inset-0 z-20" style={{ opacity: crossfading ? 1 : 0, transition: crossfading ? 'opacity 1s ease' : 'none' }}>
            <SlideRenderer item={nextItem} />
          </div>
        )}
        <TickerOverlay config={{
          enabled: channel.ticker_enabled,
          text: channel.ticker_text,
          height: channel.ticker_height,
          bg_color: channel.ticker_bg_color,
          bg_opacity: channel.ticker_bg_opacity,
          speed: channel.ticker_speed,
          font_family: channel.ticker_font_family,
        }} />
        <LogoOverlay config={{
          enabled: channel.logo_enabled,
          url: channel.logo_url,
          max_height: channel.logo_max_width,
          x: channel.logo_x,
          y: channel.logo_y,
        }} />
      </div>
      <div className="h-14 border-t border-border bg-card flex items-center justify-center gap-3 px-4">
        <Button variant="ghost" size="icon" onClick={() => advance(-1)}><ChevronLeft className="w-5 h-5" /></Button>
        <Button variant="ghost" size="icon" onClick={() => setPaused(!paused)}>
          {paused ? <Play className="w-5 h-5" /> : <Pause className="w-5 h-5" />}
        </Button>
        <Button variant="ghost" size="icon" onClick={() => advance(1)}><ChevronRight className="w-5 h-5" /></Button>
        <span className="text-xs font-mono text-muted-foreground ml-3">
          {activeIndex + 1}/{items.length} — {currentItem.title}
        </span>
      </div>
    </div>
  );
}
