/**
 * SlideRenderer.tsx — Renders a single slide by type.
 *
 * Everything that can plausibly break a third-party page on the TV is
 * exposed as a switchable option (see src/lib/playerModes.ts) so it can be
 * toggled live from the debug panel (?debug=1):
 *  - tvAssets: images use media.tv_url when available (1920x1080 max)
 *  - websiteMode: 'screenshot' | 'iframe' | 'auto' (auto = iframe w/ fallbacks)
 *  - iframe sandbox / allow-scripts / allow-same-origin / referrer policy
 *  - iframe logical viewport width + zoom (renders at 1920 and scales to fit)
 *  - screenshot wait seconds + cache-busting refresh
 *  - image timeout / video stall thresholds, object-fit
 */
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { perfMetrics } from '@/lib/perfMetrics';
import { buildScreenshotUrl, buildMicrolinkUrl } from '@/lib/screenshot';
import { preloadImage, releaseImage } from '@/lib/imageCache';
import type { WebsiteMode } from '@/lib/playerModes';

/** Global live-iframe budget (options.maxConcurrentIframes). */
let liveIframes = 0;
function acquireIframeSlot(max: number): boolean {
  if (liveIframes >= Math.max(1, max)) return false;
  liveIframes++;
  return true;
}
function releaseIframeSlot() {
  liveIframes = Math.max(0, liveIframes - 1);
}

/** Which layer a slide is rendered in — drives video preload policy. */
export type SlidePhase = 'active' | 'next' | 'buffered';

interface SlideItem {
  id: string;
  type: string;
  title: string;
  url: string | null;
  content: string | null;
  tv_url?: string | null;
}

export interface SlideRenderOptions {
  tvAssets: boolean;
  websiteMode: WebsiteMode;
  objectFit: 'contain' | 'cover';
  imageTimeoutMs: number;
  videoStallMs: number;
  iframeSandbox: boolean;
  iframeScripts: boolean;
  iframeSameOrigin: boolean;
  iframeReferrer: boolean;
  iframeZoom: number;
  iframeFallbackMs: number;
  iframeViewportWidth: number;
  maxConcurrentIframes: number;
  screenshotWait: number;
  screenshotRefresh: boolean;
}

export const DEFAULT_RENDER_OPTIONS: SlideRenderOptions = {
  tvAssets: true,
  websiteMode: 'auto',
  objectFit: 'contain',
  imageTimeoutMs: 10000,
  videoStallMs: 15000,
  iframeSandbox: true,
  iframeScripts: true,
  iframeSameOrigin: true,
  iframeReferrer: false,
  iframeZoom: 100,
  iframeFallbackMs: 5000,
  iframeViewportWidth: 1920,
  maxConcurrentIframes: 1,
  screenshotWait: 0,
  screenshotRefresh: false,
};

interface SlideRendererProps {
  item: SlideItem;
  onLoadError?: (slideId: string, error: string) => void;
  options?: Partial<SlideRenderOptions>;
  phase?: SlidePhase;
}

function extractYouTubeId(url: string): string | null {
  const match = url.match(/(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|watch\?v=|shorts\/))([^?&/#]+)/);
  return match?.[1] || null;
}

type LoadStage = 'iframe' | 'screenshot' | 'microlink' | 'weblight' | 'failed';

/**
 * Sites that refuse to be framed (X-Frame-Options / CSP frame-ancestors) show a browser error page
 * inside the iframe, and the cross-origin frame cannot be inspected. In 'auto' mode we ask the server
 * once per URL (/api/frameable) and go straight to the screenshot when framing is refused.
 */
const frameableCache = new Map<string, Promise<boolean | null>>();
function checkFrameable(url: string): Promise<boolean | null> {
  let p = frameableCache.get(url);
  if (!p) {
    p = fetch(`/api/frameable?url=${encodeURIComponent(url)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => (d && typeof d.frameable === 'boolean' ? d.frameable : null))
      .catch(() => null);
    frameableCache.set(url, p);
  }
  return p;
}

/** A slide URL saved without a scheme ("example.com/page") would load as a path on this site. */
const absoluteUrl = (u: string) => (/^[a-z][a-z0-9+.-]*:/i.test(u) ? u : `https://${u.replace(/^\/+/, '')}`);

function WebsiteSlide({
  item: rawItem,
  onLoadError,
  o,
}: { item: SlideItem; onLoadError?: (id: string, err: string) => void; o: SlideRenderOptions }) {
  const item = useMemo(() => ({ ...rawItem, url: absoluteUrl(rawItem.url!) }), [rawItem]);
  const forceScreenshot = o.websiteMode === 'screenshot';
  const forceIframe = o.websiteMode === 'iframe';
  const [stage, setStage] = useState<LoadStage>(forceScreenshot ? 'screenshot' : 'iframe');
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [iframeLoaded, setIframeLoaded] = useState(false);
  // In 'auto' mode the iframe is mounted only after the frame check answers (or 2.5 s pass), so a site
  // that refuses framing never flashes the browser's "Can't open this page" error before the screenshot.
  const autoMode = !forceScreenshot && !forceIframe;
  const [frameGate, setFrameGate] = useState<'wait' | 'go'>(autoMode ? 'wait' : 'go');

  useEffect(() => {
    if (!autoMode) { setFrameGate('go'); return; }
    let live = true;
    setFrameGate('wait');
    const cap = new Promise<null>((res) => setTimeout(() => res(null), 2500));
    Promise.race([checkFrameable(item.url!), cap]).then((ok) => {
      if (!live) return;
      if (ok === false) setStage((s) => (s === 'iframe' ? 'screenshot' : s));
      setFrameGate('go');
    });
    return () => { live = false; };
  }, [item.url, autoMode]);

  const shotOpts = {
    wait: o.screenshotWait || undefined,
    refresh: o.screenshotRefresh ? Math.floor(Date.now() / 600000) : undefined,
  };
  const screenshotUrl = buildScreenshotUrl(item.url!, shotOpts);
  const microlinkUrl = buildMicrolinkUrl(item.url!);
  const weblightUrl = buildScreenshotUrl(item.url!, { ...shotOpts, wait: Math.max(10, o.screenshotWait) });

  useEffect(() => {
    setStage(forceScreenshot ? 'screenshot' : 'iframe');
    setIframeLoaded(false);
    if (forceScreenshot) return;
    const timer = setTimeout(() => {
      if (forceIframe) return;
      try {
        const iframe = iframeRef.current;
        if (!iframeLoaded && iframe) {
          const doc = iframe.contentDocument;
          if (!doc || !doc.body || doc.body.children.length === 0) {
            setStage('screenshot');
          }
        }
      } catch { /* Cross-origin access is expected; onLoad below confirms navigation. */ }
    }, o.iframeFallbackMs);
    return () => clearTimeout(timer);
  }, [item.id, item.url, forceScreenshot, forceIframe, iframeLoaded, o.iframeFallbackMs]);

  /**
   * Live-iframe budget. TV_SAFE allows one at a time; a slide that cannot get a
   * slot degrades to its screenshot instead of being dropped. This is a global
   * rendering-cost cap, never a change of the slide's configured method.
   */
  useEffect(() => {
    if (stage !== 'iframe') return;
    if (!acquireIframeSlot(o.maxConcurrentIframes)) {
      setStage('screenshot');
      return;
    }
    return () => releaseIframeSlot();
  }, [stage, o.maxConcurrentIframes]);



  // Measure the frame so the iframe can render at a desktop viewport and be scaled down
  useEffect(() => {
    if (stage !== 'iframe') return;
    const measure = () => {
      const el = wrapRef.current;
      if (el) setBox({ w: el.clientWidth, h: el.clientHeight });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [stage]);

  const handleScreenshotError = useCallback(() => setStage('microlink'), []);
  const handleMicrolinkError = useCallback(() => setStage('weblight'), []);
  const handleWeblightError = useCallback(() => {
    setStage('failed');
    onLoadError?.(item.id, `Could not load ${item.url}`);
  }, [item.id, item.url, onLoadError]);
  const handleIframeError = useCallback(() => { if (!forceIframe) setStage('screenshot'); }, [forceIframe]);

  const sandbox = useMemo(() => {
    if (!o.iframeSandbox) return undefined;
    const parts = ['allow-popups', 'allow-forms'];
    if (o.iframeScripts) parts.push('allow-scripts');
    if (o.iframeSameOrigin) parts.push('allow-same-origin');
    return parts.join(' ');
  }, [o.iframeSandbox, o.iframeScripts, o.iframeSameOrigin]);

  if (stage === 'failed') return null;

  const vw = Math.max(320, o.iframeViewportWidth);
  const vh = Math.round(vw * 9 / 16);
  const scale = (box.w ? box.w / vw : 1) * (o.iframeZoom / 100);

  return (
    <div ref={wrapRef} className="w-full h-full relative bg-black overflow-hidden">
      {stage === 'screenshot' && (
        <img src={screenshotUrl} alt={item.title} className="absolute inset-0 w-full h-full" style={{ objectFit: o.objectFit }} onError={handleScreenshotError} />
      )}
      {stage === 'microlink' && (
        <img src={microlinkUrl} alt={item.title} className="absolute inset-0 w-full h-full" style={{ objectFit: o.objectFit }} onError={handleMicrolinkError} />
      )}
      {stage === 'weblight' && (
        <img src={weblightUrl} alt={item.title} className="absolute inset-0 w-full h-full" style={{ objectFit: o.objectFit }} onError={handleWeblightError} />
      )}
      {stage === 'iframe' && frameGate === 'go' && (
        <iframe
          ref={iframeRef}
          src={item.url!}
          className="absolute top-0 left-0 border-0"
          title={item.title}
          referrerPolicy={o.iframeReferrer ? 'no-referrer-when-downgrade' : 'no-referrer'}
          allow="autoplay; fullscreen"
          {...(sandbox ? { sandbox } : {})}
          style={{
            width: `${vw}px`,
            height: `${box.h && box.w ? Math.round(box.h / (scale || 1)) : vh}px`,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
            background: 'transparent',
          }}
          onError={handleIframeError}
          onLoad={() => setIframeLoaded(true)}
        />
      )}
    </div>
  );
}

function ImageSlide({
  item,
  onLoadError,
  o,
  isScreenshot = false,
}: { item: SlideItem; onLoadError?: (id: string, err: string) => void; o: SlideRenderOptions; isScreenshot?: boolean }) {
  const [failed, setFailed] = useState(false);
  const [decoded, setDecoded] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout>>();
  const startRef = useRef<number>(performance.now());

  const usingTvAsset = o.tvAssets && !!item.tv_url;
  // Stored screenshot slides get their thum.io URL rebuilt to a forced 16:9 capture
  const rawSrc = usingTvAsset ? item.tv_url! : item.url!;
  const src = isScreenshot && !usingTvAsset
    ? buildScreenshotUrl(rawSrc, {
        wait: o.screenshotWait || undefined,
        refresh: o.screenshotRefresh ? Math.floor(Date.now() / 600000) : undefined,
      })
    : rawSrc;

  /**
   * Decode-before-swap: the bitmap is fully decoded off-screen (img.decode(),
   * with an onload fallback inside imageCache) before the <img> is painted, so
   * the main thread never decodes during a transition. The decoded bitmap is
   * released as soon as this slide leaves the buffer window (unmount).
   */
  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    setDecoded(false);
    startRef.current = performance.now();

    timerRef.current = setTimeout(() => {
      if (cancelled) return;
      setFailed(true);
      onLoadError?.(item.id, `Image load timeout: ${src}`);
    }, o.imageTimeoutMs);

    (async () => {
      let ok = false;
      try {
        ok = await preloadImage(src);
      } catch {
        ok = false;
      }
      if (cancelled) return;
      if (timerRef.current) clearTimeout(timerRef.current);
      if (ok) {
        perfMetrics.recordImageDecode(performance.now() - startRef.current, usingTvAsset);
        setDecoded(true);
      } else {
        setFailed(true);
        onLoadError?.(item.id, `Image failed to load: ${src}`);
      }
    })();

    return () => {
      cancelled = true;
      if (timerRef.current) clearTimeout(timerRef.current);
      releaseImage(src);
    };
  }, [item.id, src, onLoadError, o.imageTimeoutMs, usingTvAsset]);

  if (failed) return null;
  if (!decoded) return <div className="w-full h-full bg-black" />;

  return (
    <img
      src={src}
      alt={item.title}
      className="w-full h-full bg-black" style={{ objectFit: o.objectFit }}
      onError={() => {
        setFailed(true);
        onLoadError?.(item.id, `Image failed to load: ${src}`);
      }}
    />
  );
}

function VideoSlide({
  item,
  onLoadError,
  o,
  phase = 'active',
}: { item: SlideItem; onLoadError?: (id: string, err: string) => void; o: SlideRenderOptions; phase?: SlidePhase }) {
  const [failed, setFailed] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const stallTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const startRef = useRef<number>(performance.now());

  /** Videos are never buffered ahead: only the active/next slide may fetch. */
  const buffered = phase === 'buffered';

  useEffect(() => {
    if (buffered) return;
    setFailed(false);
    startRef.current = performance.now();
    stallTimerRef.current = setTimeout(() => {
      const v = videoRef.current;
      if (v && (v.readyState < 3 || v.paused)) {
        setFailed(true);
        onLoadError?.(item.id, `Video stalled: ${item.url}`);
      }
    }, o.videoStallMs);
    return () => { if (stallTimerRef.current) clearTimeout(stallTimerRef.current); };
  }, [item.id, item.url, onLoadError, o.videoStallMs, buffered]);

  if (failed) return null;

  return (
    <video
      ref={videoRef}
      key={item.id}
      src={item.url!}
      poster={item.tv_url || undefined}
      preload={buffered ? 'none' : 'auto'}
      className="w-full h-full bg-black" style={{ objectFit: o.objectFit }}
      autoPlay={!buffered}
      muted
      loop
      playsInline
      onPlaying={() => {
        if (stallTimerRef.current) clearTimeout(stallTimerRef.current);
        perfMetrics.recordVideoStart(performance.now() - startRef.current);
      }}
      onError={() => {
        if (stallTimerRef.current) clearTimeout(stallTimerRef.current);
        setFailed(true);
        onLoadError?.(item.id, `Video failed: ${item.url}`);
      }}
      onStalled={() => {
        if (stallTimerRef.current) clearTimeout(stallTimerRef.current);
        stallTimerRef.current = setTimeout(() => {
          setFailed(true);
          onLoadError?.(item.id, `Video stalled: ${item.url}`);
        }, 5000);
      }}
    />
  );
}


export default function SlideRenderer({ item, onLoadError, options, phase = 'active' }: SlideRendererProps) {
  const o: SlideRenderOptions = { ...DEFAULT_RENDER_OPTIONS, ...options };


  if ((item.type === 'image' || item.type === 'screenshot') && item.url) {
    return <ImageSlide item={item} onLoadError={onLoadError} o={o} isScreenshot={item.type === 'screenshot'} />;
  }

  if (item.type === 'video' && item.url) {
    return <VideoSlide item={item} onLoadError={onLoadError} o={o} phase={phase} />;
  }

  if (item.type === 'youtube' && item.url) {
    const videoId = extractYouTubeId(item.url);
    if (!videoId) return null;
    return (
      <iframe
        src={`https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&mute=1&loop=1&playlist=${videoId}&controls=0&modestbranding=1&rel=0&showinfo=0`}
        className="w-full h-full border-0"
        allow="autoplay; encrypted-media"
        title={item.title}
      />
    );
  }

  if (item.type === 'website' && item.url) {
    try {
      // Same normalisation as WebsiteSlide: "example.com/page" means https://example.com/page, not a path on
      // this site (which the same-origin guard below would drop, leaving a black slide).
      const url = new URL(absoluteUrl(item.url), window.location.href);
      if (!['http:', 'https:'].includes(url.protocol) || url.origin === window.location.origin) return null;
    } catch {
      return null;
    }
    return <WebsiteSlide item={item} onLoadError={onLoadError} o={o} />;
  }

  if (item.type === 'text' && item.content) {
    return (
      <div className="w-full h-full flex items-center justify-center p-12 bg-black">
        <div className="text-4xl font-bold text-white whitespace-pre-wrap text-center max-w-4xl">{item.content}</div>
      </div>
    );
  }

  return null;
}
