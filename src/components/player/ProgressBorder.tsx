/**
 * ProgressBorder.tsx — Pure CSS progress frame.
 *
 * Four absolutely positioned bars (left, bottom, right, top) animate with
 * transform: scaleX()/scaleY() only, so the whole effect lives on the
 * compositor and keeps moving even when the main thread is blocked.
 * No rAF, no timers, no canvas. Animation resets via the `key` prop.
 */
import React from 'react';

interface ProgressBorderProps {
  enabled: boolean;
  duration: number;
  slideKey: number;
  activeIndex: number;
  crossfading: boolean;
  borderWidth?: number;
  borderColor?: string;
  glow?: boolean;
}

export default function ProgressBorder({
  enabled,
  duration,
  slideKey,
  activeIndex,
  crossfading,
  borderWidth = 3,
  borderColor = '#D4A843',
  glow = false,
}: ProgressBorderProps) {
  if (!enabled || crossfading) return null;

  const total = Math.max(0.1, duration);
  // Each side owns a quarter of the total duration and starts after the
  // previous one has fully unwound.
  const quarter = total / 4;
  const shadow = glow ? `0 0 6px ${borderColor}80` : undefined;

  const bar = (
    axis: 'x' | 'y',
    origin: string,
    delay: number,
    style: React.CSSProperties,
  ): React.CSSProperties => ({
    position: 'absolute',
    backgroundColor: borderColor,
    boxShadow: shadow,
    transformOrigin: origin,
    animationName: axis === 'x' ? 'vibetv-border-x' : 'vibetv-border-y',
    animationDuration: `${quarter}s`,
    animationDelay: `${delay}s`,
    animationTimingFunction: 'linear',
    animationFillMode: 'both',
    animationIterationCount: 1,
    ...style,
  });

  return (
    <div
      key={slideKey}
      className="absolute inset-0 pointer-events-none"
      style={{ zIndex: 30 }}
    >
      {/* 
        Unwind order: counter-clockwise starting from top-left.
        Path: Left (Top->Bottom) -> Bottom (Left->Right) -> Right (Bottom->Top) -> Top (Right->Left)
      */}
      <div style={bar('y', 'center bottom', 0, { top: 0, left: 0, bottom: 0, width: borderWidth })} />
      <div style={bar('x', 'right center', quarter, { bottom: 0, left: 0, right: 0, height: borderWidth })} />
      <div style={bar('y', 'center top', quarter * 2, { top: 0, right: 0, bottom: 0, width: borderWidth })} />
      <div style={bar('x', 'left center', quarter * 3, { top: 0, left: 0, right: 0, height: borderWidth })} />
    </div>
  );
}
