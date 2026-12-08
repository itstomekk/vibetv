/**
 * LogoOverlay.tsx — Displays a logo image at configurable position.
 *
 * NOTES:
 * - Position uses CSS left% / bottom%. The admin allows -10% to +110%
 *   so the logo can be partially off-screen intentionally.
 * - The logo has no background/padding — it's a raw image with drop-shadow.
 * - TODO: Consider adding opacity control and optional background pill.
 */
import React from 'react';

interface LogoConfig {
  enabled: boolean;
  url: string | null;
  max_height: number;
  x: number;
  y: number;
}

interface LogoOverlayProps {
  config: LogoConfig;
}

export default function LogoOverlay({ config }: LogoOverlayProps) {
  if (!config.enabled || !config.url) return null;

  return (
    <div
      className="absolute pointer-events-none"
      style={{ left: `${config.x}%`, bottom: `${config.y}%`, zIndex: 40 }}
    >
      <img
        src={config.url}
        alt="Logo"
        style={{ maxHeight: `${config.max_height}px`, width: 'auto' }}
        className="drop-shadow-lg"
      />
    </div>
  );
}
