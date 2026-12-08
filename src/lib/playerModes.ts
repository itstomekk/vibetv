/**
 * playerModes.ts — Switchable runtime "modes" for the TV player.
 *
 * Goal: instead of one hardcoded safe-mode path, every performance-relevant
 * behaviour is an individually togglable flag so it can be A/B tested on the
 * real device (LG 50UR7800PSB / webOS 25, firmware 04.60.08).
 *
 * Resolution order (lowest → highest priority):
 *   1. Device defaults (webOS UA → conservative preset)
 *   2. localStorage override (set from the debug panel, persists across reloads)
 *   3. URL query params (?mode=lite&transition=cut&preload=0 ...)
 *
 * Live changes are broadcast via useSyncExternalStore so toggling in the debug
 * panel applies instantly, without a reload.
 */
import { useSyncExternalStore } from 'react';

export type TransitionMode = 'fade' | 'cut';
export type WebsiteMode = 'auto' | 'iframe' | 'screenshot';

export interface PlayerModes {
  /** Umbrella label of the active preset */
  preset: PresetName;
  /** Hard cut vs 1s opacity crossfade */
  transition: TransitionMode;
  /** Keep the incoming slide mounted during the transition (needed for fade) */
  dualLayer: boolean;
  /** Prefer media.tv_url (1920x1080 JPEG) over the original upload */
  tvAssets: boolean;
  /** Hidden <video preload="metadata"> for the next video slide */
  videoPreload: boolean;
  /** Preload the next image with new Image() */
  imagePreload: boolean;
  /** How website slides are rendered */
  websiteMode: WebsiteMode;
  /** Draw the animated progress border */
  progressBorder: boolean;
  /** Canvas shadowBlur on the progress border (expensive on ARM) */
  borderGlow: boolean;
  /** Ticker / logo / clock overlays */
  overlays: boolean;
  /** Skip a slide that failed to load */
  skipFailed: boolean;
  /** Wake Lock + mousemove ping anti-screensaver loop */
  antiSleep: boolean;
  /** Generative Tone.js ambient audio */
  audio: boolean;

  // ---- tunable parameters (debug panel sliders) ----
  /** How many upcoming slides get warmed in the background */
  preloadCount: number;
  /** GPU promotion (translateZ/backface) on slide layers */
  gpuLayers: boolean;
  /** How media fills the frame */
  objectFit: 'contain' | 'cover';
  /** ms before an image is declared failed */
  imageTimeoutMs: number;
  /** ms before a video is declared stalled */
  videoStallMs: number;

  // ---- website / iframe debugging knobs ----
  /** Apply the sandbox attribute at all (off = fully unsandboxed iframe) */
  iframeSandbox: boolean;
  /** sandbox allow-scripts */
  iframeScripts: boolean;
  /** sandbox allow-same-origin (needed by many JS apps for storage) */
  iframeSameOrigin: boolean;
  /** send a normal referrer instead of no-referrer */
  iframeReferrer: boolean;
  /** CSS zoom applied to the iframe, percent */
  iframeZoom: number;
  /** ms to wait before the auto fallback to a screenshot kicks in */
  iframeFallbackMs: number;
  /** logical viewport width the iframe renders at (scaled to fit) */
  iframeViewportWidth: number;
  /** how many live iframes may exist at once (global rendering cost cap) */
  maxConcurrentIframes: number;
  /** extra seconds the screenshot service waits for the page to settle */
  screenshotWait: number;
  /** cache-bust the screenshot every load */
  screenshotRefresh: boolean;
}

export type PresetName = 'auto' | 'tv_safe' | 'minimal' | 'lite' | 'balanced' | 'full' | 'custom';

const BASE: PlayerModes = {
  preset: 'balanced',
  transition: 'fade',
  dualLayer: true,
  tvAssets: true,
  videoPreload: true,
  imagePreload: true,
  websiteMode: 'auto',
  progressBorder: true,
  borderGlow: true,
  overlays: true,
  skipFailed: true,
  antiSleep: true,
  audio: true,

  preloadCount: 2,
  gpuLayers: true,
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
  maxConcurrentIframes: 2,
  screenshotWait: 0,
  // Website screenshots are re-captured periodically so pages never show a
  // stale thum.io capture from hours/days ago. Disable with ?shotrefresh=0.
  screenshotRefresh: true,
};


/** Named presets, from most conservative to richest. */
export const PRESETS: Record<Exclude<PresetName, 'auto' | 'custom'>, PlayerModes> = {
  /**
   * TV_SAFE — the default when there are no URL params and no localStorage
   * override. Cuts global rendering cost only: it never changes the per-slide
   * loading method, so websiteMode stays 'auto' and slides explicitly set to
   * iframe still load as live iframes (capped at one at a time).
   */
  tv_safe: {
    ...BASE,
    preset: 'tv_safe',
    transition: 'cut',
    dualLayer: false,
    borderGlow: false,
    overlays: true,
    gpuLayers: false,
    skipFailed: true,
    audio: false,
    videoPreload: false,
    preloadCount: 2,
    objectFit: 'contain',
    websiteMode: 'auto',
    maxConcurrentIframes: 1,
    iframeFallbackMs: 8000,
  },
  /** Absolute barebones — one layer, no canvas, no overlays, no preload. */
  minimal: {
    ...BASE,
    preset: 'minimal',
    transition: 'cut',
    dualLayer: false,
    tvAssets: true,
    videoPreload: false,
    imagePreload: false,
    websiteMode: 'screenshot',
    progressBorder: false,
    borderGlow: false,
    overlays: false,
    skipFailed: true,
    antiSleep: true,
    audio: false,
    preloadCount: 0,
  },
  /** Recommended LG webOS mode — overlays kept, everything expensive removed. */
  lite: {
    ...BASE,
    preset: 'lite',
    transition: 'cut',
    dualLayer: false,
    tvAssets: true,
    videoPreload: false,
    imagePreload: true,
    websiteMode: 'screenshot',
    progressBorder: true,
    borderGlow: false,
    overlays: true,
    audio: false,
    preloadCount: 2,
  },
  /** Middle ground — fade crossfade back on, still screenshot-only websites. */
  balanced: {
    ...BASE,
    preset: 'balanced',
    transition: 'fade',
    dualLayer: true,
    videoPreload: true,
    websiteMode: 'screenshot',
    borderGlow: false,
    audio: false,
    preloadCount: 2,
  },
  /** Desktop/preview quality — everything on. */
  full: {
    ...BASE,
    preset: 'full',
    transition: 'fade',
    dualLayer: true,
    videoPreload: true,
    imagePreload: true,
    websiteMode: 'auto',
    progressBorder: true,
    borderGlow: true,
    overlays: true,
    audio: true,
    preloadCount: 3,
  },

};

export const isWebOS = (): boolean =>
  typeof navigator !== 'undefined' && /Web0S|webOS|Large Screen|NetCast|LG Browser/i.test(navigator.userAgent);

const STORAGE_KEY = 'vibetv:modes';

/** TV_SAFE is the baseline for every device unless overridden. */
function autoPreset(): PlayerModes {
  return { ...PRESETS.tv_safe, preset: 'tv_safe' };
}

function fromUrl(base: PlayerModes): PlayerModes {
  if (typeof window === 'undefined') return base;
  const q = new URLSearchParams(window.location.search);
  const out = { ...base };
  const bool = (k: string, apply: (v: boolean) => void) => {
    const v = q.get(k);
    if (v === '1' || v === 'true') apply(true);
    else if (v === '0' || v === 'false') apply(false);
  };

  const preset = q.get('mode') as PresetName | null;
  if (preset && preset !== 'auto' && preset !== 'custom' && PRESETS[preset]) {
    Object.assign(out, PRESETS[preset]);
  }

  const tx = q.get('transition');
  if (tx === 'cut' || tx === 'fade') { out.transition = tx; out.dualLayer = tx === 'fade'; }

  const web = q.get('website');
  if (web === 'iframe' || web === 'screenshot' || web === 'auto') out.websiteMode = web;

  bool('preload', v => { out.videoPreload = v; out.imagePreload = v; });
  bool('tvassets', v => { out.tvAssets = v; });
  bool('border', v => { out.progressBorder = v; });
  bool('glow', v => { out.borderGlow = v; });
  bool('overlays', v => { out.overlays = v; });
  bool('skipfailed', v => { out.skipFailed = v; });
  bool('antisleep', v => { out.antiSleep = v; });
  bool('audio', v => { out.audio = v; });
  bool('gpu', v => { out.gpuLayers = v; });
  bool('sandbox', v => { out.iframeSandbox = v; });
  bool('scripts', v => { out.iframeScripts = v; });
  bool('sameorigin', v => { out.iframeSameOrigin = v; });
  bool('referrer', v => { out.iframeReferrer = v; });
  bool('shotrefresh', v => { out.screenshotRefresh = v; });

  const num = (k: string, apply: (v: number) => void) => {
    const v = q.get(k);
    if (v !== null && v !== '' && !Number.isNaN(Number(v))) apply(Number(v));
  };
  num('buffer', v => { out.preloadCount = v; });
  num('zoom', v => { out.iframeZoom = v; });
  num('iframewait', v => { out.iframeFallbackMs = v; });
  num('vw', v => { out.iframeViewportWidth = v; });
  num('shotwait', v => { out.screenshotWait = v; });
  num('imgtimeout', v => { out.imageTimeoutMs = v; });
  num('vidstall', v => { out.videoStallMs = v; });

  const fit = q.get('fit');
  if (fit === 'contain' || fit === 'cover') out.objectFit = fit;

  // legacy ?safe=1/0 still honoured
  bool('safe', v => Object.assign(out, v ? PRESETS.lite : PRESETS.full));


  return out;
}

function initial(): PlayerModes {
  let modes = autoPreset();
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    // Anti-sleep may be switched off briefly by the self-test idle probe, but
    // must never survive a TV restart or an interrupted test run.
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PlayerModes>;
      const { antiSleep: _staleAntiSleep, ...persisted } = parsed;
      modes = { ...modes, ...persisted, antiSleep: true };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(persisted));
    }
  } catch { /* ignore */ }
  modes = fromUrl(modes);
  return modes;
}

let state: PlayerModes = initial();
const listeners = new Set<() => void>();

function emit() { listeners.forEach(l => l()); }

export function getPlayerModes(): PlayerModes { return state; }

export function setPlayerModes(patch: Partial<PlayerModes>) {
  const next = { ...state, ...patch };
  // any manual toggle that isn't a preset switch marks the config as custom
  if (!('preset' in patch)) next.preset = 'custom';
  state = next;
  try {
    // Keep antiSleep session-only. In particular, the test harness deliberately
    // disables it for one phase and may be interrupted before cleanup runs.
    const { antiSleep: _sessionOnly, ...persisted } = next;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(persisted));
  } catch { /* ignore */ }
  emit();
}

export function applyPreset(name: Exclude<PresetName, 'auto' | 'custom'>) {
  setPlayerModes({ ...PRESETS[name], preset: name });
}

export function resetPlayerModes() {
  try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
  state = fromUrl(autoPreset());
  emit();
}

export function usePlayerModes(): PlayerModes {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    () => state,
    () => state,
  );
}

/** True when the URL explicitly pins a preset (?mode=... or legacy ?safe=). */
export function hasUrlPresetOverride(): boolean {
  if (typeof window === 'undefined') return false;
  const q = new URLSearchParams(window.location.search);
  return q.get('mode') !== null || q.get('safe') !== null;
}

/** True when ?debug=1 is present in the URL. */
export function isDebugEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  const q = new URLSearchParams(window.location.search);
  return q.get('debug') === '1' || q.get('a') === 'a';
}

if (typeof console !== 'undefined') {
  console.info('[PlayerModes]', state.preset, JSON.stringify(state));
}
