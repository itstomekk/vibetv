/**
 * DebugOverlay.tsx — Debug HUD + live mode switcher (?debug=1, legacy ?a=a).
 *
 * Top bar:    current slide title, position, elapsed/remaining time
 * Bottom-left: playback controls (prev / pause / next / reload)
 * Right panel: device info, memory, perf metrics, and every switchable
 *              parameter (transitions, buffers, iframe/website behaviour)
 *              so each one can be A/B tested directly on the TV.
 *
 * Tick rate: 1Hz.
 */
import { useState, useEffect, forwardRef } from 'react';
import {
  usePlayerModes, setPlayerModes, applyPreset, resetPlayerModes, isWebOS,
  type PlayerModes, type PresetName,
} from '@/lib/playerModes';
import { perfMetrics } from '@/lib/perfMetrics';
import type { AntiSleepStatus } from './AntiSleep';

interface DebugOverlayProps {
  enabled: boolean;
  currentIndex: number;
  totalSlides: number;
  currentItem: { title: string; type: string; duration: number } | null;
  nextItem: { title: string } | null;
  defaultDuration: number;
  slideKey: number;
  paused: boolean;
  failedCount?: number;
  antiSleepStatus?: AntiSleepStatus;
  onNext?: () => void;
  onPrev?: () => void;
  onTogglePause?: () => void;
}

const PRESET_BUTTONS: Exclude<PresetName, 'auto' | 'custom'>[] = ['tv_safe', 'minimal', 'lite', 'balanced', 'full'];

const PLAYBACK_TOGGLES: { key: keyof PlayerModes; label: string }[] = [
  { key: 'tvAssets', label: 'TV assets' },
  { key: 'videoPreload', label: 'Video preload' },
  { key: 'imagePreload', label: 'Image preload' },
  { key: 'progressBorder', label: 'Border' },
  { key: 'borderGlow', label: 'Border glow' },
  { key: 'overlays', label: 'Overlays' },
  { key: 'skipFailed', label: 'Skip failed' },
  { key: 'antiSleep', label: 'Anti-sleep' },
  { key: 'audio', label: 'Audio' },
  { key: 'gpuLayers', label: 'GPU layers' },
];

const WEB_TOGGLES: { key: keyof PlayerModes; label: string }[] = [
  { key: 'iframeSandbox', label: 'sandbox' },
  { key: 'iframeScripts', label: 'allow-scripts' },
  { key: 'iframeSameOrigin', label: 'same-origin' },
  { key: 'iframeReferrer', label: 'referrer' },
  { key: 'screenshotRefresh', label: 'shot cache-bust' },
];

const NUMBERS: { key: keyof PlayerModes; label: string; steps: number[] }[] = [
  { key: 'preloadCount', label: 'Load buffer', steps: [0, 1, 2, 3, 5] },
  { key: 'iframeZoom', label: 'Iframe zoom %', steps: [50, 75, 100, 125, 150] },
  { key: 'iframeViewportWidth', label: 'Iframe vw', steps: [1280, 1440, 1600, 1920, 2560] },
  { key: 'iframeFallbackMs', label: 'Iframe wait ms', steps: [2000, 5000, 8000, 10000, 20000] },
  { key: 'maxConcurrentIframes', label: 'Max iframes', steps: [1, 2, 3] },
  { key: 'screenshotWait', label: 'Shot wait s', steps: [0, 3, 5, 10, 20] },
  { key: 'imageTimeoutMs', label: 'Img timeout ms', steps: [5000, 10000, 20000, 40000] },
  { key: 'videoStallMs', label: 'Vid stall ms', steps: [5000, 15000, 30000, 60000] },
];

const Btn = forwardRef<HTMLButtonElement, { active?: boolean; onClick: () => void; children: React.ReactNode }>(
  function Btn({ active, onClick, children }, ref) {
  return (
    <button
      ref={ref}
      onClick={onClick}
      className="px-1.5 py-0.5 rounded border text-[10px] font-mono transition-colors"
      style={{
        borderColor: active ? '#0f0' : '#0f04',
        background: active ? '#0f03' : 'transparent',
        color: active ? '#0f0' : '#8f8',
      }}
    >
      {children}
    </button>
  );
});

function NumRow({ label, value, steps, onPick }: { label: string; value: number; steps: number[]; onPick: (v: number) => void }) {
  return (
    <div className="flex items-center justify-between gap-1">
      <span style={{ color: '#8f8' }} className="whitespace-nowrap">{label}</span>
      <span className="flex gap-1 flex-wrap justify-end">
        {steps.map(s => (
          <Btn key={s} active={value === s} onClick={() => onPick(s)}>{s}</Btn>
        ))}
      </span>
    </div>
  );
}

export default function DebugOverlay({
  enabled,
  currentIndex,
  totalSlides,
  currentItem,
  nextItem,
  defaultDuration,
  slideKey,
  paused,
  failedCount = 0,
  antiSleepStatus = 'starting',
  onNext,
  onPrev,
  onTogglePause,
}: DebugOverlayProps) {
  const [remaining, setRemaining] = useState(0);
  const [metrics, setMetrics] = useState(perfMetrics.getSnapshot());
  const [wide, setWide] = useState(true);
  const [liveLog, setLiveLog] = useState<string[]>([]);
  const modes = usePlayerModes();
  const duration = currentItem?.duration || defaultDuration;

  useEffect(() => {
    if (!enabled || !currentItem) return;
    setRemaining(duration);
    if (paused) return;
    const interval = setInterval(() => {
      setRemaining(r => Math.max(0, r - 1));
      setMetrics(perfMetrics.getSnapshot());
    }, 1000);
    return () => clearInterval(interval);
  }, [enabled, slideKey, currentItem, duration, paused]);

  useEffect(() => {
    if (!enabled) return;
    const add = (message: string) => setLiveLog(lines => [`${new Date().toLocaleTimeString()} ${message}`, ...lines].slice(0, 8));
    add(`slide ${currentIndex + 1}/${totalSlides}: ${currentItem?.title || '—'}`);
  }, [enabled, slideKey, currentIndex, totalSlides, currentItem?.title]);

  useEffect(() => {
    if (!enabled) return;
    const onError = (event: ErrorEvent) => setLiveLog(lines => [`${new Date().toLocaleTimeString()} ERROR ${event.message}`, ...lines].slice(0, 8));
    const onRejection = (event: PromiseRejectionEvent) => setLiveLog(lines => [`${new Date().toLocaleTimeString()} REJECT ${String(event.reason)}`, ...lines].slice(0, 8));
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
  }, [enabled]);

  if (!enabled) return null;

  const cmp = metrics.cmp;
  const elapsed = Math.max(0, duration - remaining);

  return (
    <>
      {/* Top bar — what's on screen right now */}
      <div
        className="absolute left-0 right-0 top-0 pointer-events-none"
        style={{ zIndex: 60 }}
      >
        <div className="mx-auto w-fit flex items-center gap-3 bg-black/80 px-3 py-1 rounded-b font-mono text-xs" style={{ color: '#0f0' }}>
          <span style={{ color: '#fff' }}>{currentItem?.title || '—'}</span>
          <span>[{currentItem?.type}]</span>
          <span>{currentIndex + 1}/{totalSlides}</span>
          <span>{elapsed}s / {duration}s</span>
          <span style={{ color: '#0ff' }}>next: {nextItem?.title || '—'}</span>
          {paused && <span style={{ color: '#ff0' }}>⏸</span>}
        </div>
      </div>

      {/* Playback controls */}
      <div className="absolute" style={{ bottom: 60, left: 16, zIndex: 60 }}>
        <div className="flex gap-1 bg-black/80 rounded p-1">
          <Btn onClick={() => onPrev?.()}>◀ prev</Btn>
          <Btn active={paused} onClick={() => onTogglePause?.()}>{paused ? '▶ play' : '⏸ pause'}</Btn>
          <Btn onClick={() => onNext?.()}>next ▶</Btn>
          <Btn onClick={() => window.location.reload()}>⟳ reload</Btn>
        </div>
      </div>

      {/* Status + mode switcher */}
      <div className="absolute" style={{ top: 40, bottom: 40, right: 16, zIndex: 60, width: wide ? 460 : 260 }}>
        <div className="bg-black/90 rounded px-3 py-2 font-mono text-[11px] leading-tight space-y-1 h-full overflow-auto" style={{ color: '#0f0' }}>
          <div className="flex items-center justify-between">
            <span style={{ color: '#0ff' }}>webOS: {isWebOS() ? 'yes' : 'no'} · preset: {modes.preset}</span>
            <Btn onClick={() => setWide(w => !w)}>{wide ? '⤡ narrow' : '⤢ wide'}</Btn>
          </div>
          <div style={{ color: '#0ff' }}>failed slides: {failedCount}</div>
          <div style={{ color: antiSleepStatus === 'active' ? '#0f0' : '#fa0' }}>anti-sleep media: {antiSleepStatus}</div>

          <div className="mt-1 pt-1 border-t border-green-500/30" style={{ color: '#aaa' }}>
            <div style={{ color: '#fff' }}>LIVE LOG</div>
            {liveLog.map((line, index) => <div key={`${line}-${index}`} className="truncate">{line}</div>)}
          </div>

          {/* Memory */}
          <div className="mt-1 pt-1 border-t border-green-500/30" style={{ color: '#6cf' }}>
            <div>
              JS heap: {metrics.jsHeapMb}MB used / {metrics.jsHeapLimitMb || '?'}MB limit
              {metrics.jsHeapLimitMb ? ` (${metrics.jsHeapPct}%)` : ' (unavailable)'}
            </div>
            <div>
              free: {metrics.jsHeapFreeMb}MB · allocated: {metrics.jsHeapTotalMb}MB
              {metrics.deviceMemoryGb ? ` · device RAM: ${metrics.deviceMemoryGb}GB` : ''}
            </div>
            {metrics.jsHeapLimitMb > 0 && (
              <div className="h-1 mt-0.5 rounded" style={{ background: '#0f02' }}>
                <div style={{ width: `${Math.min(100, metrics.jsHeapPct)}%`, height: '100%', background: metrics.jsHeapPct > 80 ? '#f44' : '#0f0', borderRadius: 2 }} />
              </div>
            )}
          </div>

          <div className="mt-1 pt-1 border-t border-green-500/30" style={{ color: '#fa0' }}>
            <div>Switch: {metrics.slideSwitchLast}ms (avg {metrics.slideSwitchAvg})</div>
            <div>Img decode: {metrics.imageDecodeLast}ms (avg {metrics.imageDecodeAvg})</div>
            <div>Vid start: {metrics.videoStartLast}ms (avg {metrics.videoStartAvg})</div>
            <div>Late transitions: {metrics.lateTransitions}</div>
          </div>

          <div className="mt-1 pt-1 border-t border-green-500/30" style={{ color: '#f6f' }}>
            <div>fade {cmp.switchFadeAvg}ms (n={cmp.switchFadeN}) · cut {cmp.switchCutAvg}ms (n={cmp.switchCutN})</div>
            <div>tv {cmp.decodeTvAvg}ms (n={cmp.decodeTvN}) · orig {cmp.decodeOriginalAvg}ms (n={cmp.decodeOriginalN})</div>
          </div>

          <div className="mt-1 pt-1 border-t border-green-500/30 space-y-1">
            <div style={{ color: '#fff' }}>PRESET</div>
            <div className="flex flex-wrap gap-1">
              {PRESET_BUTTONS.map(p => (
                <Btn key={p} active={modes.preset === p} onClick={() => applyPreset(p)}>{p}</Btn>
              ))}
              <Btn onClick={() => resetPlayerModes()}>auto</Btn>
            </div>

            <div style={{ color: '#fff' }}>TRANSITION</div>
            <div className="flex gap-1">
              <Btn active={modes.transition === 'cut'} onClick={() => setPlayerModes({ transition: 'cut', dualLayer: false })}>hard cut</Btn>
              <Btn active={modes.transition === 'fade'} onClick={() => setPlayerModes({ transition: 'fade', dualLayer: true })}>fade 1s</Btn>
            </div>

            <div style={{ color: '#fff' }}>MEDIA FIT</div>
            <div className="flex gap-1">
              {(['contain', 'cover'] as const).map(f => (
                <Btn key={f} active={modes.objectFit === f} onClick={() => setPlayerModes({ objectFit: f })}>{f}</Btn>
              ))}
            </div>

            <div style={{ color: '#fff' }}>WEBSITES</div>
            <div className="flex gap-1">
              {(['screenshot', 'iframe', 'auto'] as const).map(m => (
                <Btn key={m} active={modes.websiteMode === m} onClick={() => setPlayerModes({ websiteMode: m })}>{m}</Btn>
              ))}
            </div>
            <div className="flex flex-wrap gap-1">
              {WEB_TOGGLES.map(t => (
                <Btn
                  key={t.key as string}
                  active={Boolean(modes[t.key])}
                  onClick={() => setPlayerModes({ [t.key]: !modes[t.key] } as Partial<PlayerModes>)}
                >
                  {t.label}
                </Btn>
              ))}
            </div>

            <div style={{ color: '#fff' }}>FLAGS</div>
            <div className="flex flex-wrap gap-1">
              {PLAYBACK_TOGGLES.map(t => (
                <Btn
                  key={t.key as string}
                  active={Boolean(modes[t.key])}
                  onClick={() => setPlayerModes({ [t.key]: !modes[t.key] } as Partial<PlayerModes>)}
                >
                  {t.label}
                </Btn>
              ))}
            </div>

            <div style={{ color: '#fff' }}>PARAMETERS</div>
            <div className="space-y-1">
              {NUMBERS.map(n => (
                <NumRow
                  key={n.key as string}
                  label={n.label}
                  value={modes[n.key] as number}
                  steps={n.steps}
                  onPick={(v) => setPlayerModes({ [n.key]: v } as unknown as Partial<PlayerModes>)}
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
