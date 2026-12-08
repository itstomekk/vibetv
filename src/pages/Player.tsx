/**
 * Player.tsx — Full-screen TV player, loaded at /s/:slug
 *
 * Every performance-relevant behaviour is driven by switchable modes
 * (src/lib/playerModes.ts) so they can be A/B tested live on the TV via
 * the debug panel (?debug=1).
 */
import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { useParams } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import type { SynthConfig } from '@/lib/synthEngine';

/** Tone.js is ~400kB — kept out of the player's critical path via dynamic import. */
const loadSynth = () => import('@/lib/synthEngine');
const stopSynthEngine = () => { void loadSynth().then(m => m.stopSynthEngine()); };
import { useAntiSleep, type AntiSleepStatus } from '@/components/player/AntiSleep';
import { usePlayerModes, isDebugEnabled, applyPreset, hasUrlPresetOverride, PRESETS, type PresetName } from '@/lib/playerModes';
import { perfMetrics } from '@/lib/perfMetrics';
import { buildScreenshotUrl } from '@/lib/screenshot';
import { preloadImage, retainOnly } from '@/lib/imageCache';
import SlideRenderer, { type SlideRenderOptions } from '@/components/player/SlideRenderer';

import TickerOverlay from '@/components/player/TickerOverlay';
import LogoOverlay from '@/components/player/LogoOverlay';
import ProgressBorder from '@/components/player/ProgressBorder';
import ClockOverlay from '@/components/player/ClockOverlay';
import DebugPanel from '@/components/player/DebugPanel';

interface PlaylistItem {
  id: string;
  type: string;
  title: string;
  url: string | null;
  content: string | null;
  duration: number;
  order_index: number;
  enabled: boolean;
  tv_url?: string | null;
  notes?: string | null;
}

interface ChannelData {
  id: string;
  name: string;
  slug: string;
  default_duration: number;
  transition_style: string;
  autoplay_videos: boolean;
  mute_videos: boolean;
  show_progress_border: boolean;
  ticker_enabled: boolean;
  ticker_height: number;
  ticker_bg_color: string;
  ticker_bg_opacity: number;
  ticker_text: string;
  ticker_speed: number;
  ticker_font_family: string;
  ticker_mode: string;
  logo_enabled: boolean;
  logo_url: string | null;
  logo_max_width: number;
  logo_x: number;
  logo_y: number;
  clock_enabled: boolean;
  clock_position: string;
  clock_show_blockheight: boolean;
  clock_font_family: string;
  clock_font_size: number;
  clock_color: string;
  clock_blockheight_font_size: number;
  clock_blockheight_color: string;
  progress_border_width: number;
  progress_border_color: string;
}

const TRANSITION_MS_FADE = 1000;
const TRANSITION_MS_CUT = 16;

/** GPU-promoted style for slide containers — forces compositing on WebOS */
const gpuLayerStyle: React.CSSProperties = {
  transform: 'translateZ(0)',
  backfaceVisibility: 'hidden',
  willChange: 'opacity',
};

export interface PlayerProps {
  /** Slug override — used when the player is embedded (self-test lab). */
  slugOverride?: string;
  /** Self-test mode: disables the watchdog / nightly / configured reloads. */
  testMode?: boolean;
  /** Reported whenever a slide fails to load. */
  onSlideFailed?: (slideId: string) => void;
  /** Reported on every slide change. */
  onSlideChange?: (info: { index: number; total: number; title: string; type: string; duration: number }) => void;
}

export default function Player({ slugOverride, testMode = false, onSlideFailed, onSlideChange }: PlayerProps = {}) {
  const { channelSlug, slug } = useParams();

  const resolvedSlug = slugOverride || slug || channelSlug ||
    (typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('slug') || undefined : undefined);


  const modes = usePlayerModes();
  const debugEnabled = isDebugEnabled();

  const [channel, setChannel] = useState<ChannelData | null>(null);
  const [items, setItems] = useState<PlaylistItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [displayIndex, setDisplayIndex] = useState(0);
  const [crossfading, setCrossfading] = useState(false);
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState('');
  const [slideKey, setSlideKey] = useState(0);
  const [failedSlideIds, setFailedSlideIds] = useState<Set<string>>(new Set());
  const [antiSleepStatus, setAntiSleepStatus] = useState<AntiSleepStatus>('starting');
  const timerRef = useRef<ReturnType<typeof setTimeout>>();
  const reloadTimerRef = useRef<ReturnType<typeof setTimeout>>();

  // ---- watchdog / crash forensics (no UI) ----
  const lastAdvanceRef = useRef(Date.now());
  const bootTimeRef = useRef(Date.now());
  const currentDurationRef = useRef(30);

  /** On boot: preserve the previous heartbeat so we can see where it died. */
  useEffect(() => {
    try {
      const prev = localStorage.getItem('vibetv_heartbeat');
      if (prev) localStorage.setItem('vibetv_last_crash', prev);
      localStorage.setItem('vibetv_heartbeat', JSON.stringify({ index: 0, timestamp: Date.now() }));
    } catch { /* storage unavailable */ }
  }, []);

  /** Stall watchdog + nightly reload (never in self-test mode). */
  useEffect(() => {
    if (testMode) return;
    const iv = setInterval(() => {
      const now = Date.now();
      const limit = Math.max(60000, currentDurationRef.current * 2000);
      if (now - lastAdvanceRef.current > limit) {
        location.reload();
        return;
      }
      const openMs = now - bootTimeRef.current;
      const d = new Date();
      if (openMs > 60 * 60 * 1000 && d.getHours() === 4 && d.getMinutes() < 5) {
        location.reload();
      }
    }, 10000);
    return () => clearInterval(iv);
  }, [testMode]);


  // A self-test intentionally disables anti-sleep during its idle probe. That
  // mode is persisted by the debug store and can survive an interrupted test,
  // so production playback must never inherit the stale `false` value.
  const handleAntiSleepStatus = useCallback((status: AntiSleepStatus) => setAntiSleepStatus(status), []);
  useAntiSleep(testMode ? modes.antiSleep : true, handleAntiSleepStatus);
  /** Videos are never buffered ahead — the single HW decoder belongs to the
   *  active slide. Readiness is therefore never a reason to skip a video. */
  const isVideoReady = useCallback((_url: string) => true, []);

  const handleSlideLoadError = useCallback((slideId: string) => {
    onSlideFailed?.(slideId);
    setFailedSlideIds(prev => {
      if (prev.has(slideId)) return prev;
      const next = new Set(prev);
      next.add(slideId);
      return next;
    });
  }, [onSlideFailed]);


  /**
   * Stable identity — recreating this array every render used to retrigger
   * the preload effect on every state change (a real perf leak on TV).
   * If EVERY slide has failed we fall back to the full list instead of showing
   * an empty player: better a retrying slide than a black "no items" screen.
   */
  const visibleItems = useMemo(() => {
    if (!modes.skipFailed) return items;
    const filtered = items.filter(i => !failedSlideIds.has(i.id));
    return filtered.length > 0 ? filtered : items;
  }, [items, failedSlideIds, modes.skipFailed]);

  /** Every renderer-facing knob, forwarded from the live modes store. */
  const renderOptions = useMemo<SlideRenderOptions>(() => ({
    tvAssets: modes.tvAssets,
    websiteMode: modes.websiteMode,
    objectFit: modes.objectFit,
    imageTimeoutMs: modes.imageTimeoutMs,
    videoStallMs: modes.videoStallMs,
    iframeSandbox: modes.iframeSandbox,
    iframeScripts: modes.iframeScripts,
    iframeSameOrigin: modes.iframeSameOrigin,
    iframeReferrer: modes.iframeReferrer,
    iframeZoom: modes.iframeZoom,
    iframeFallbackMs: modes.iframeFallbackMs,
    iframeViewportWidth: modes.iframeViewportWidth,
    maxConcurrentIframes: modes.maxConcurrentIframes,
    screenshotWait: modes.screenshotWait,
    screenshotRefresh: modes.screenshotRefresh,
  }), [modes]);

  const optionsForItem = useCallback((item: PlaylistItem): SlideRenderOptions => {
    if (item.type !== 'website' || !item.notes) return renderOptions;
    try {
      const notes = JSON.parse(item.notes) as { iframeZoom?: number };
      const iframeZoom = Number(notes.iframeZoom);
      return Number.isFinite(iframeZoom)
        ? { ...renderOptions, iframeZoom: Math.max(25, Math.min(200, iframeZoom)) }
        : renderOptions;
    } catch {
      return renderOptions;
    }
  }, [renderOptions]);


  /**
   * Forgive failed slides quickly. A 25-minute self-test showed a playlist
   * shrinking from 6 to 4 slides after two transient video failures and never
   * recovering, so the retry window is short: one bad load must not remove
   * content for the rest of the day.
   */
  useEffect(() => {
    if (failedSlideIds.size === 0) return;
    const t = setTimeout(() => setFailedSlideIds(new Set()), 90 * 1000);
    return () => clearTimeout(t);
  }, [failedSlideIds]);


  /**
   * Background load buffer — decodes the next `modes.preloadCount` images
   * (img.decode(), hard cap of 3 decoded bitmaps) so nothing decodes during a
   * transition. Anything outside the window is released so its bitmap is freed.
   * Videos are NEVER buffered ahead: the TV has one hardware decoder.
   */
  useEffect(() => {
    if (visibleItems.length === 0) return;
    const depth = Math.max(0, Math.min(5, modes.preloadCount));
    const window_: string[] = [];

    const urlFor = (item: PlaylistItem): string | null => {
      if (!item.url) return null;
      if (item.type === 'image') return item.tv_url && modes.tvAssets ? item.tv_url : item.url;
      if (item.type === 'screenshot') return item.tv_url && modes.tvAssets ? item.tv_url : buildScreenshotUrl(item.url);
      if (item.type === 'website' && modes.websiteMode !== 'iframe') return buildScreenshotUrl(item.url);
      return null;
    };

    const current = visibleItems[activeIndex];
    const currentUrl = current ? urlFor(current) : null;
    if (currentUrl) window_.push(currentUrl);

    for (let step = 1; step <= depth; step++) {
      const item = visibleItems[(activeIndex + step) % visibleItems.length];
      if (!item) continue;
      const url = urlFor(item);
      if (!url) continue;
      window_.push(url);
      if (modes.imagePreload) void preloadImage(url);
    }

    retainOnly(window_);
  }, [activeIndex, visibleItems, modes.imagePreload, modes.tvAssets, modes.preloadCount, modes.websiteMode]);


  useEffect(() => {
    const load = async () => {
      if (!resolvedSlug) { setError('Missing channel'); return; }

      const { data: ch } = await supabase.from('channels').select('*').eq('slug', resolvedSlug).single();
      if (!ch) { setError('Channel not found'); return; }

      setChannel(ch as unknown as ChannelData);

      const { data: playlistItems } = await supabase.from('playlist_items')
        .select('*').eq('channel_id', ch.id).eq('enabled', true).order('order_index');
      setItems((playlistItems as PlaylistItem[]) || []);
      setLoaded(true);

      const { data: pc } = await supabase.from('player_configs').select('config_json').eq('channel_id', ch.id).maybeSingle();
      if (pc && !testMode) {
        const cfg = pc.config_json as any;
        if (cfg?.autoReloadInterval && cfg.autoReloadInterval > 0) {
          reloadTimerRef.current = setTimeout(() => window.location.reload(), cfg.autoReloadInterval);
        }
        // Player mode chosen in the control room. URL params still win so a
        // technician standing at the TV can override it on the spot.
        const wanted = cfg?.playerPreset as PresetName | undefined;
        if (wanted && wanted in PRESETS && !hasUrlPresetOverride()) {
          applyPreset(wanted as Exclude<PresetName, 'auto' | 'custom'>);
        }
      }


      if (!modes.audio) return;

      const { data: tvAssign } = await supabase.from('synth_assignments')
        .select('preset_id, enabled').eq('scope_type', 'tv').eq('scope_id', ch.id).eq('enabled', true).maybeSingle();
      let presetId = tvAssign?.preset_id;
      if (!presetId) {
        const { data: globalAssign } = await supabase.from('synth_assignments')
          .select('preset_id, enabled').eq('scope_type', 'global').eq('enabled', true).maybeSingle();
        presetId = globalAssign?.preset_id;
      }
      if (presetId) {
        const { data: preset } = await supabase.from('synth_presets').select('config_json').eq('id', presetId).single();
        if (preset) {
          const synthCfg = preset.config_json as unknown as SynthConfig;
          if (synthCfg.enabled) {
            const startAudio = () => {
              void loadSynth().then(m => m.startSynthEngine(synthCfg));
              document.removeEventListener('click', startAudio);
              document.removeEventListener('keydown', startAudio);
            };
            document.addEventListener('click', startAudio, { once: true });
            document.addEventListener('keydown', startAudio, { once: true });
          }
        }
      }
    };
    load();
    return () => {
      stopSynthEngine();
      if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current);
    };
  }, [resolvedSlug, modes.audio]);

  /** Stop audio immediately when the mode is switched off from the debug panel */
  useEffect(() => { if (!modes.audio) stopSynthEngine(); }, [modes.audio]);

  const goTo = useCallback((nextIdx: number) => {
    const hardCut = modes.transition === 'cut';
    const transitionMs = hardCut ? TRANSITION_MS_CUT : TRANSITION_MS_FADE;
    const switchStart = performance.now();
    setCrossfading(true);
    setDisplayIndex(nextIdx);
    setTimeout(() => {
      setActiveIndex(nextIdx);
      setCrossfading(false);
      setSlideKey(k => k + 1);
      perfMetrics.recordSlideSwitch(performance.now() - switchStart, {
        safeMode: modes.preset === 'lite' || modes.preset === 'minimal',
        transition: hardCut ? 'cut' : 'fade',
      });
    }, transitionMs);
  }, [modes.transition, modes.preset]);

  const advance = useCallback(() => {
    if (visibleItems.length <= 1) return;

    let nextIdx = (activeIndex + 1) % visibleItems.length;
    let skipped = 0;
    while (skipped < visibleItems.length - 1) {
      const candidate = visibleItems[nextIdx];
      if (candidate.type === 'video' && candidate.url && !isVideoReady(candidate.url)) {
        nextIdx = (nextIdx + 1) % visibleItems.length;
        skipped++;
      } else {
        break;
      }
    }
    goTo(nextIdx);
  }, [visibleItems, activeIndex, isVideoReady, goTo]);

  const goPrev = useCallback(() => {
    if (visibleItems.length <= 1) return;
    goTo((activeIndex - 1 + visibleItems.length) % visibleItems.length);
  }, [visibleItems.length, activeIndex, goTo]);

  useEffect(() => {
    if (paused || visibleItems.length === 0 || !channel || crossfading) return;
    const item = visibleItems[activeIndex];
    if (!item) { setActiveIndex(0); return; }
    const dur = (item.duration || channel.default_duration) * 1000;
    const scheduledAt = performance.now();
    timerRef.current = setTimeout(() => {
      const lateBy = performance.now() - scheduledAt - dur;
      if (lateBy > 300) perfMetrics.recordLateTransition();
      advance();
    }, dur);
    return () => { if (timerRef.current) clearTimeout(timerRef.current); };
  }, [activeIndex, paused, visibleItems, channel, advance, crossfading, slideKey]);

  useEffect(() => {
    const handler = (e: MessageEvent) => {
      if (e.data?.type === 'togglePause') setPaused(p => !p);
      if (e.data?.type === 'next') advance();
      if (e.data?.type === 'prev') goPrev();
    };
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, [advance, goPrev]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      switch (e.key) {
        case ' ': e.preventDefault(); setPaused(p => !p); break;
        case 'ArrowRight': advance(); break;
        case 'ArrowLeft': goPrev(); break;
        case 'f': case 'F':
          if (document.fullscreenElement) document.exitFullscreen();
          else document.documentElement.requestFullscreen();
          break;
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [advance, goPrev]);

  /** Heartbeat: record every slide advance for the watchdog + crash forensics. */
  useEffect(() => {
    if (!channel || visibleItems.length === 0) return;
    const idx = Math.min(activeIndex, visibleItems.length - 1);
    const item = visibleItems[idx];
    currentDurationRef.current = item?.duration || channel.default_duration;
    lastAdvanceRef.current = Date.now();
    if (item) {
      onSlideChange?.({
        index: idx,
        total: visibleItems.length,
        title: item.title,
        type: item.type,
        duration: item.duration || channel.default_duration,
      });
    }
    try {
      localStorage.setItem(
        'vibetv_heartbeat',
        JSON.stringify({ index: activeIndex, timestamp: Date.now() }),
      );
    } catch { /* storage unavailable */ }
  }, [activeIndex, slideKey, channel, visibleItems, onSlideChange]);


  if (error) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-black">
        <div className="text-center">
          <p className="text-red-500 text-lg font-mono">{error}</p>
          <p className="text-gray-500 text-sm mt-2">Check your URL and try again.</p>
        </div>
      </div>
    );
  }

  if (!channel || visibleItems.length === 0) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-black">
        <div className="text-center">
          <div className="w-3 h-3 bg-amber-400 rounded-full mx-auto mb-4 animate-pulse" />
          <p className="text-gray-500 font-mono text-sm">
            {!channel || !loaded ? 'Loading channel...' : 'No enabled items in playlist'}
          </p>
        </div>
      </div>
    );
  }

  const tickerActive = modes.overlays && channel.ticker_enabled && channel.ticker_text;
  const tickerBottom = tickerActive && channel.ticker_mode === 'bottom';
  const tickerHeight = tickerBottom ? channel.ticker_height : 0;

  const safeActiveIndex = Math.min(activeIndex, visibleItems.length - 1);
  const currentItem = visibleItems[safeActiveIndex];
  const nextIndex = (safeActiveIndex + 1) % visibleItems.length;
  const nextItem = crossfading
    ? visibleItems[Math.min(displayIndex, visibleItems.length - 1)]
    : visibleItems[nextIndex];

  const currentDuration = currentItem?.duration || channel.default_duration;
  const showSecondLayer = modes.dualLayer && visibleItems.length > 1;

  return (
    <div
      className={`h-screen w-screen overflow-hidden bg-black relative select-none ${debugEnabled ? '' : 'cursor-none'}`}
      style={{ aspectRatio: '16/9' }}
    >
      {/* Active slide — GPU promoted */}
      <div
        className="absolute left-0 right-0 top-0"
        style={{ ...(modes.gpuLayers ? gpuLayerStyle : {}), zIndex: 10, bottom: `${tickerHeight}px` }}
      >
        <div className="w-full h-full">
          <SlideRenderer
            item={crossfading && !showSecondLayer ? nextItem : currentItem}
            onLoadError={handleSlideLoadError}
            options={optionsForItem(crossfading && !showSecondLayer ? nextItem : currentItem)}
            phase="active"
          />

        </div>
      </div>

      {/* Incoming layer exists only during the fade: hidden slides never mount or fetch. */}
      {showSecondLayer && crossfading && (
        <div
          className="absolute left-0 right-0 top-0"
          style={{
            ...(modes.gpuLayers ? gpuLayerStyle : {}),
            zIndex: 20,
            bottom: `${tickerHeight}px`,
            opacity: crossfading ? 1 : 0,
            transition: crossfading && modes.transition === 'fade' ? 'opacity 1s ease' : 'none',
          }}
        >
          <div className="w-full h-full">
            <SlideRenderer
              item={nextItem}
              onLoadError={handleSlideLoadError}
              options={optionsForItem(nextItem)}
              phase="active"
            />

          </div>
        </div>
      )}

      {modes.overlays && (
        <>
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

          <ClockOverlay
            enabled={channel.clock_enabled}
            position={channel.clock_position}
            showBlockHeight={channel.clock_show_blockheight}
            fontFamily={channel.clock_font_family}
            fontSize={channel.clock_font_size}
            color={channel.clock_color}
            blockheightFontSize={channel.clock_blockheight_font_size}
            blockheightColor={channel.clock_blockheight_color}
          />
        </>
      )}

      <ProgressBorder
        enabled={modes.progressBorder && channel.show_progress_border}
        duration={currentDuration}
        slideKey={slideKey}
        activeIndex={safeActiveIndex}
        crossfading={crossfading}
        borderWidth={channel.progress_border_width}
        borderColor={channel.progress_border_color}
        glow={modes.borderGlow}
      />

      <DebugPanel
        enabled={debugEnabled}
        currentIndex={safeActiveIndex}
        totalSlides={visibleItems.length}
        currentItem={currentItem}
        nextItem={nextItem}
        defaultDuration={channel.default_duration}
        slideKey={slideKey}
        paused={paused}
        failedCount={failedSlideIds.size}
        antiSleepStatus={antiSleepStatus}
        onNext={advance}
        onPrev={goPrev}
        onTogglePause={() => setPaused(p => !p)}
      />

      {paused && !debugEnabled && (
        <div className="absolute top-4 left-1/2 -translate-x-1/2 bg-black/80 backdrop-blur-sm px-4 py-2 rounded-lg" style={{ zIndex: 50 }}>
          <span className="font-mono text-sm text-amber-400">⏸ PAUSED</span>
        </div>
      )}
    </div>
  );
}
