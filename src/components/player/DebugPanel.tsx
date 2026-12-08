/**
 * DebugPanel.tsx — Lazy wrapper around the debug HUD.
 *
 * The whole panel (and every toggle UI in it) lives in a dynamic chunk that is
 * only fetched when ?debug=1 is present. Without it nothing mounts and no debug
 * code ships on the critical path.
 */
import { lazy, Suspense } from 'react';
import type { ComponentProps } from 'react';
import type DebugOverlayType from './DebugOverlay';

const DebugOverlay = lazy(() => import('./DebugOverlay'));

type Props = ComponentProps<typeof DebugOverlayType>;

export default function DebugPanel({ enabled, ...rest }: Props) {
  if (!enabled) return null;
  return (
    <Suspense fallback={null}>
      <DebugOverlay enabled {...rest} />
    </Suspense>
  );
}
