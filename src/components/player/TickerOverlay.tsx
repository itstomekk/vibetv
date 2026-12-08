/**
 * TickerOverlay.tsx — Scrolling text ticker at the bottom of the player.
 *
 * NOTES:
 * - CSS animation defined in index.css as `ticker-scroll`.
 * - The ticker always renders at position: absolute bottom: 0.
 *   The "over" vs "bottom" mode distinction is handled by the parent
 *   (Player.tsx) adjusting the slide container's bottom offset.
 * - Font size is auto-calculated as 45% of ticker height.
 * - BUG: Ticker speed slider min=30 in admin, but DB default is 20.
 *   This means channels created before the slider was added may have
 *   speed=20, which is faster than the admin UI allows setting.
 * - TODO: The ticker only scrolls the text once then repeats. For very
 *   short text, there's a visible gap. Consider duplicating the text
 *   to create seamless looping.
 */
import React, { useRef, useState, useEffect } from 'react';

interface TickerConfig {
  enabled: boolean;
  text: string;
  height: number;
  bg_color: string;
  bg_opacity: number;
  speed: number;
  font_family: string;
}

interface TickerOverlayProps {
  config: TickerConfig;
}

export default function TickerOverlay({ config }: TickerOverlayProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const [calculatedDuration, setCalculatedDuration] = useState<number>(config.speed || 20);

  useEffect(() => {
    const updateDuration = () => {
      if (!textRef.current || !containerRef.current) return;
      
      const containerWidth = containerRef.current.offsetWidth;
      // offsetWidth on the span includes the padding-left: 100% (containerWidth)
      const totalSpanWidth = textRef.current.offsetWidth;
      
      if (containerWidth > 0 && totalSpanWidth > 0) {
        // config.speed is seconds for ONE viewport-width (containerWidth) to pass.
        // The total distance the span travels is its own width (totalSpanWidth).
        // Velocity = containerWidth / config.speed (pixels per second)
        // Duration = totalSpanWidth / Velocity = (totalSpanWidth / containerWidth) * config.speed
        const duration = (totalSpanWidth / containerWidth) * (config.speed || 20);
        setCalculatedDuration(duration);
      }
    };

    updateDuration();
    
    // Use ResizeObserver for more robust width tracking
    const observer = new ResizeObserver(updateDuration);
    if (containerRef.current) observer.observe(containerRef.current);
    if (textRef.current) observer.observe(textRef.current);

    return () => observer.disconnect();
  }, [config.text, config.speed, config.font_family, config.height]);

  if (!config.enabled || !config.text) return null;

  return (
    <div 
      ref={containerRef}
      className="absolute bottom-0 left-0 right-0 overflow-hidden" 
      style={{ height: config.height, zIndex: 25 }}
    >
      <div className="absolute inset-0" style={{ backgroundColor: config.bg_color, opacity: config.bg_opacity }} />
      <div className="relative w-full overflow-hidden h-full">
        <span
          ref={textRef}
          className="inline-block whitespace-nowrap font-medium text-white ticker-scroll"
          style={{
            '--ticker-duration': `${calculatedDuration}s`,
            fontSize: `${Math.max(12, config.height * 0.45)}px`,
            lineHeight: `${config.height}px`,
            fontFamily: config.font_family || 'Inter',
          } as React.CSSProperties}
        >
          {config.text}
        </span>
      </div>
    </div>
  );
}
