/**
 * ClockOverlay.tsx — Displays time + optional Bitcoin block height.
 *
 * NOTES:
 * - Block height is fetched from mempool.space API every 60s.
 * - The Bitcoin SVG logo is inline to avoid external dependencies.
 * - Position offsets are fixed px values (16px). If the ticker is in
 *   "bottom" mode, bottom positions use 60px offset to clear it —
 *   but this is hardcoded and doesn't adapt to actual ticker height.
 *   → TODO: Accept tickerHeight prop and adjust bottom positions.
 * - Font loading: Relies on Google Fonts loaded in index.css.
 *   If a selected font isn't in that import, it falls back silently.
 */
import { useState, useEffect } from 'react';

interface ClockOverlayProps {
  enabled: boolean;
  position: string;
  showBlockHeight: boolean;
  fontFamily?: string;
  fontSize?: number;
  color?: string;
  blockheightFontSize?: number;
  blockheightColor?: string;
}

export default function ClockOverlay({ enabled, position, showBlockHeight, fontFamily = 'JetBrains Mono', fontSize = 14, color = '#fcd34d', blockheightFontSize = 10, blockheightColor = '#f59e0b' }: ClockOverlayProps) {
  const [time, setTime] = useState('');
  const [blockHeight, setBlockHeight] = useState<number | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const tick = () => {
      const now = new Date();
      setTime(now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    };
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !showBlockHeight) return;
    const fetchHeight = async () => {
      try {
        const res = await fetch('https://mempool.space/api/blocks/tip/height');
        if (res.ok) setBlockHeight(await res.json());
      } catch {}
    };
    fetchHeight();
    const interval = setInterval(fetchHeight, 60000);
    return () => clearInterval(interval);
  }, [enabled, showBlockHeight]);

  if (!enabled) return null;

  const positionStyles: Record<string, React.CSSProperties> = {
    'top-left': { top: 16, left: 16 },
    'top-right': { top: 16, right: 16 },
    'bottom-left': { bottom: 60, left: 16 },
    'bottom-right': { bottom: 60, right: 16 },
  };

  return (
    <div
      className="absolute pointer-events-none"
      style={{ ...positionStyles[position] || positionStyles['top-right'], zIndex: 35 }}
    >
      <div className="bg-black/70 backdrop-blur-sm rounded px-3 py-1.5 text-right">
        <div className="font-semibold tracking-wider" style={{ fontFamily, fontSize: `${fontSize}px`, color }}>{time}</div>
        {showBlockHeight && blockHeight !== null && (
          <div className="tracking-wide flex items-center justify-end gap-1" style={{ fontFamily, fontSize: `${blockheightFontSize}px`, color: blockheightColor }}>
            <svg viewBox="0 0 64 64" style={{ width: `${blockheightFontSize + 2}px`, height: `${blockheightFontSize + 2}px` }} fill="none">
              <rect x="2" y="2" width="60" height="60" rx="8" fill="#F7931A" />
              <path d="M41.5 27.2c.6-4-2.4-6.2-6.6-7.6l1.3-5.4-3.3-.8-1.3 5.2c-.9-.2-1.7-.4-2.6-.6l1.3-5.3-3.3-.8-1.3 5.4c-.7-.2-1.4-.3-2.1-.5l-4.5-1.1-.9 3.5s2.4.6 2.4.6c1.3.3 1.6 1.2 1.5 1.9l-1.5 6.2c.1 0 .2 0 .3.1h-.3l-2.2 8.7c-.2.4-.6 1.1-1.5.8 0 0-2.4-.6-2.4-.6l-1.6 3.8 4.3 1.1c.8.2 1.6.4 2.3.6l-1.4 5.5 3.3.8 1.3-5.4c.9.2 1.8.5 2.6.7l-1.3 5.3 3.3.8 1.4-5.5c5.5 1 9.6.6 11.4-4.4 1.4-4-.1-6.3-3-7.8 2.1-.5 3.7-1.9 4.2-4.8zm-7.5 10.5c-1 4-7.8 1.8-10 1.3l1.8-7.1c2.2.5 9.3 1.6 8.2 5.8zm1-10.6c-.9 3.7-6.6 1.8-8.4 1.3l1.6-6.5c1.8.5 7.8 1.3 6.8 5.2z" fill="white"/>
            </svg>
            {blockHeight.toLocaleString()}
          </div>
        )}
      </div>
    </div>
  );
}
