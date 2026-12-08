/**
 * AntiSleep.tsx — Lightweight LG webOS idle prevention.
 *
 * Keep this intentionally simple for LG 50UR7800PSB:
 * - loop silent audio (not video), so webOS sees active media without taking
 *   the TV's single hardware video decoder away from slide playback
 * - request Screen Wake Lock when available
 * - keep the old mousemove ping as a harmless secondary fallback
 * - soft reload every 50 minutes
 *
 * Can be disabled at runtime from the debug panel (modes.antiSleep).
 *
 * IMPORTANT — what this file CANNOT fix:
 * LG webOS TVs have OS-level idle protections that live outside the browser
 * sandbox and are invisible/unreachable to any web page:
 *   - Settings > General > Support/Eco > "Auto Power Off" / "Screen Off"
 *     timer (turns the panel off after N minutes of no *IR/remote* input;
 *     synthetic DOM events do not count)
 *   - Signage/hospitality "No Signal Power Off" and "No IR Power Off"
 *   - The physical/system screensaver logo (some webOS Signage builds run
 *     this as a separate compositor layer on top of the browser, so it can
 *     appear even while the page is fully awake and rendering)
 * These must be disabled from the TV's own settings menu (or an LG Pro:Centric
 * / Signage device-management profile) — no Wake Lock, media trick, or
 * synthetic input from this app can suppress them. This module only defends
 * the parts that ARE reachable: browser-level display sleep and any
 * "no user activity" heuristic webOS derives from DOM/media events.
 */
import { useEffect } from 'react';

const SOFT_RELOAD_MS = 50 * 60 * 1000;
const WAKE_LOCK_REFRESH_MS = 45 * 1000;
const ACTIVITY_PING_MS = 30 * 1000;


/**
 * A one-second, mono PCM WAV containing silence. Using <audio> rather than a
 * hidden <video> is deliberate: LG TVs commonly expose one hardware video
 * decoder, and a keep-awake video can make real playlist videos black/stall.
 */
function createSilentWavUrl(): string {
  const sampleRate = 8000;
  const samples = sampleRate;
  const bytes = new ArrayBuffer(44 + samples * 2);
  const view = new DataView(bytes);
  const write = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  write(0, 'RIFF');
  view.setUint32(4, 36 + samples * 2, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, 'data');
  view.setUint32(40, samples * 2, true);
  return URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
}

export type AntiSleepStatus = 'disabled' | 'starting' | 'active' | 'blocked';

export function useAntiSleep(enabled: boolean = true, onStatus?: (status: AntiSleepStatus) => void) {
  useEffect(() => {
    if (!enabled) { onStatus?.('disabled'); return; }
    onStatus?.('starting');
    let wakeLock: { released?: boolean; release: () => Promise<void>; addEventListener: (type: string, cb: () => void) => void } | null = null;
    const silentAudio = document.createElement('audio');
    const silentAudioUrl = createSilentWavUrl();
    silentAudio.src = silentAudioUrl;
    silentAudio.loop = true;
    silentAudio.preload = 'auto';
    // Signage TVs boot straight into this URL and may NEVER receive a first
    // remote interaction. Autoplay policies reliably allow *muted* media
    // without a gesture but commonly reject audible media (even at
    // volume 0.01) until one arrives. Starting muted guarantees the media
    // element is actually playing from boot; the interaction listeners
    // below unmute it opportunistically so it also satisfies TVs that key
    // "is audio playing" off the muted flag rather than volume.
    silentAudio.muted = true;
    silentAudio.defaultMuted = true;
    silentAudio.volume = 0.01;
    silentAudio.autoplay = true;
    silentAudio.setAttribute('playsinline', '');
    silentAudio.setAttribute('aria-hidden', 'true');
    silentAudio.style.display = 'none';
    document.body.appendChild(silentAudio);
    silentAudio.load();

    const keepAudioAlive = () => {
      // Intentionally NOT gated on isLgWebOs(): UA sniffing is brittle
      // (webOS UA strings vary by firmware/browser build) and this fallback
      // is harmless on any device, so it must not silently no-op on a TV
      // that the sniff fails to recognise.
      if (document.hidden) return;
      if (silentAudio.paused) {
        void silentAudio.play().then(() => onStatus?.('active')).catch(() => {
          // Fully blocked (rare once muted-by-default). Interaction
          // listeners below retry immediately when a gesture arrives.
          onStatus?.('blocked');
        });
      }
    };

    const unmuteOnce = () => {
      if (silentAudio.muted) silentAudio.muted = false;
    };

    const requestWakeLock = async () => {
      try {
        if ('wakeLock' in navigator && !document.hidden) {
          if (wakeLock && !wakeLock.released) return;
          const nav = navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<typeof wakeLock> } };
          const requestedLock = await nav.wakeLock?.request('screen');
          if (!requestedLock) return;
          wakeLock = requestedLock;
          wakeLock.addEventListener('release', () => {
            wakeLock = null;
            if (!document.hidden) setTimeout(requestWakeLock, 1000);
          });
        }
      } catch {}
    };
    if (!('wakeLock' in navigator) && typeof console !== 'undefined') {
      // Wake Lock unsupported on this browser/firmware: silent audio +
      // synthetic input are the only app-side signals left. TV-level idle
      // timers (see module doc) are NOT reachable from here regardless.
      console.info('[AntiSleep] navigator.wakeLock unsupported; relying on silent audio + synthetic input only');
    }
    requestWakeLock();
    keepAudioAlive();

    const onInteract = () => {
      requestWakeLock();
      unmuteOnce();
      keepAudioAlive();
    };
    document.addEventListener('click', onInteract);
    document.addEventListener('mousedown', onInteract);
    document.addEventListener('pointerdown', onInteract);
    document.addEventListener('keydown', onInteract);
    document.addEventListener('keyup', onInteract);
    document.addEventListener('touchstart', onInteract);
    silentAudio.addEventListener('canplay', keepAudioAlive);

    const onVisibility = () => {
      if (!document.hidden) {
        requestWakeLock();
        keepAudioAlive();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onInteract);
    window.addEventListener('pageshow', onInteract);

    const wakeLockTimer = setInterval(requestWakeLock, WAKE_LOCK_REFRESH_MS);
    const activityTimer = window.setInterval(() => {
      if (document.hidden) return;
      requestWakeLock();
      keepAudioAlive();
      document.dispatchEvent(new MouseEvent('mousemove', {
        bubbles: true,
        clientX: Math.floor(Math.random() * 10),
        clientY: Math.floor(Math.random() * 10),
      }));
      window.dispatchEvent(new MouseEvent('mousemove', {
        bubbles: true,
        clientX: 1,
        clientY: 1,
      }));
    }, ACTIVITY_PING_MS);

    const reloadTimer = setTimeout(() => window.location.reload(), SOFT_RELOAD_MS);

    return () => {
      clearInterval(wakeLockTimer);
      clearInterval(activityTimer);
      clearTimeout(reloadTimer);
      document.removeEventListener('click', onInteract);
      document.removeEventListener('mousedown', onInteract);
      document.removeEventListener('pointerdown', onInteract);
      document.removeEventListener('keydown', onInteract);
      document.removeEventListener('keyup', onInteract);
      document.removeEventListener('touchstart', onInteract);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onInteract);
      window.removeEventListener('pageshow', onInteract);
      silentAudio.pause();
      silentAudio.removeEventListener('canplay', keepAudioAlive);
      silentAudio.removeAttribute('src');
      silentAudio.load();
      silentAudio.remove();
      URL.revokeObjectURL(silentAudioUrl);
      if (wakeLock) wakeLock.release().catch(() => {});
    };
  }, [enabled, onStatus]);
}
