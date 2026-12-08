/**
 * cacheSweep.ts — Purge anything that can pin a stale version of the app.
 *
 * Runs once at boot (player + admin shell):
 *  - Unregisters any service workers (legacy installs can keep serving old
 *    bundles forever on Smart TVs that rarely power-cycle).
 *  - Deletes all Cache Storage buckets.
 *  - Drops legacy localStorage keys from older player builds.
 *  - If the URL has ?clearcache=1, also clears vibetv:* overrides and forces
 *    a hard reload loop-free (the flag is consumed before reload).
 */

const LEGACY_KEYS = [
  'vibetv_safe',
  'vibetv:safeMode',
  'vibetv:safemode',
  'nosleep',
  'vibetv_heartbeat', // watchdog heartbeat from older builds; safe to drop
];

let swept = false;

export function sweepCaches(): void {
  if (swept) return;
  swept = true;

  // 1. Service workers
  try {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistrations?.().then((regs) => {
        for (const reg of regs) reg.unregister().catch(() => {});
      }).catch(() => {});
    }
  } catch { /* ignore */ }

  // 2. Cache Storage
  try {
    if ('caches' in window) {
      caches.keys().then((names) => {
        for (const name of names) caches.delete(name).catch(() => {});
      }).catch(() => {});
    }
  } catch { /* ignore */ }

  // 3. Legacy localStorage keys
  try {
    for (const key of LEGACY_KEYS) localStorage.removeItem(key);
  } catch { /* ignore */ }

  // 4. Explicit deep-clean via ?clearcache=1 — wipes vibetv:* local overrides
  //    too, then reloads once without the param.
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('clearcache') === '1') {
      const toDelete: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && (key.startsWith('vibetv') || key.startsWith('sb-'))) toDelete.push(key);
      }
      for (const key of toDelete) localStorage.removeItem(key);
      params.delete('clearcache');
      const qs = params.toString();
      window.location.replace(window.location.pathname + (qs ? `?${qs}` : ''));
    }
  } catch { /* ignore */ }
}
