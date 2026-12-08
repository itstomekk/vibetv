/**
 * testLogger.ts — telemetry collector for the TV Self-Test Lab (/s/:slug/test).
 *
 * Design constraints (LG webOS TV, no credentials on the device):
 *  - Buffer events in memory, POST batches every FLUSH_MS to the public
 *    /api/tv-test-ingest Pages Function.
 *  - If the network drops, batches are parked in localStorage and retried on
 *    the next flush, so a mid-run reload never loses data.
 *  - On pagehide, send whatever is buffered with sendBeacon.
 */

const ENDPOINT = '/api/tv-test-ingest';
const QUEUE_KEY = 'vibetv_test_queue';
const FLUSH_MS = 15000;
const MAX_BUFFER = 400;

export interface TestEvent {
  phase: string;
  kind: string;
  ts: number;
  payload: Record<string, unknown>;
}

let runId: string | null = null;
let runCode: string | null = null;
let phase = '';
let buffer: TestEvent[] = [];
let timer: ReturnType<typeof setInterval> | undefined;
let errorCount = 0;

function post(body: unknown): Promise<Response> {
  return fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function readQueue(): TestEvent[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    return raw ? (JSON.parse(raw) as TestEvent[]) : [];
  } catch { return []; }
}

function writeQueue(events: TestEvent[]) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(events.slice(-1000)));
  } catch { /* storage full/unavailable */ }
}

/** Device fingerprint recorded once per run. */
export function deviceInfo(): Record<string, unknown> {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const webos = /web0?s|webos/i.test(ua) ? (ua.match(/(?:webOS\.?TV[-\s]?)([\d.]+)/i)?.[1] ?? 'unknown') : null;
  return {
    userAgent: ua,
    webosVersion: webos,
    screen: typeof screen !== 'undefined' ? `${screen.width}x${screen.height}` : '',
    viewport: typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight}` : '',
    dpr: typeof window !== 'undefined' ? window.devicePixelRatio : 1,
    deviceMemoryGb: (navigator as unknown as { deviceMemory?: number })?.deviceMemory ?? null,
    cores: (navigator as unknown as { hardwareConcurrency?: number })?.hardwareConcurrency ?? null,
    language: typeof navigator !== 'undefined' ? navigator.language : '',
    lastCrash: (() => { try { return localStorage.getItem('vibetv_last_crash'); } catch { return null; } })(),
  };
}

export function getRunCode() { return runCode; }
export function getErrorCount() { return errorCount; }
export function setPhase(name: string) { phase = name; }

/** Register the run server-side. Returns false when the backend is unreachable. */
export async function startRun(slug: string, profile: string): Promise<boolean> {
  buffer = [];
  errorCount = 0;
  try {
    const res = await post({ action: 'start', slug, profile, device: deviceInfo() });
    if (!res.ok) {
      console.error(`tv-test start failed [${res.status}]: ${await res.text()}`);
      return false;
    }
    const data = await res.json();
    runId = data.runId;
    runCode = data.runCode;
  } catch (err) {
    console.error('tv-test start failed:', err);
    return false;
  }

  if (timer) clearInterval(timer);
  timer = setInterval(scheduleFlush, FLUSH_MS);
  window.addEventListener('pagehide', beaconFlush);
  return true;
}

export function log(kind: string, payload: Record<string, unknown> = {}) {
  if (kind === 'error' || kind === 'slide_failed') errorCount++;
  buffer.push({ phase, kind, ts: Date.now(), payload });
  if (buffer.length >= MAX_BUFFER) scheduleFlush();
}

/** Last time a flush touched the main thread — lets sensors discount our own cost. */
let lastFlushAt = 0;
export function msSinceFlush() { return Date.now() - lastFlushAt; }

export async function flush(): Promise<void> {
  if (!runId) return;
  const pending = [...readQueue(), ...buffer];
  buffer = [];
  if (pending.length === 0) return;
  lastFlushAt = Date.now();
  // Chunked so a long run never serialises one huge JSON blob on the TV.
  const chunks: TestEvent[][] = [];
  for (let i = 0; i < pending.length; i += 100) chunks.push(pending.slice(i, i + 100));
  const failed: TestEvent[] = [];
  for (const chunk of chunks) {
    try {
      const res = await post({ action: 'batch', runId, events: chunk });
      if (!res.ok) throw new Error(`[${res.status}] ${await res.text()}`);
    } catch (err) {
      console.error('tv-test flush failed:', err);
      failed.push(...chunk);
    }
    lastFlushAt = Date.now();
  }
  writeQueue(failed);
}

/** Flush when the TV is idle so serialisation never lands inside a transition. */
function scheduleFlush() {
  const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void }).requestIdleCallback;
  if (ric) ric(() => { void flush(); }, { timeout: 3000 });
  else void flush();
}


function beaconFlush() {
  if (!runId || buffer.length === 0) return;
  const body = JSON.stringify({ action: 'batch', runId, events: buffer });
  try {
    const ok = navigator.sendBeacon?.(ENDPOINT, new Blob([body], { type: 'application/json' }));
    if (!ok) writeQueue([...readQueue(), ...buffer]);
  } catch {
    writeQueue([...readQueue(), ...buffer]);
  }
  buffer = [];
}

export async function endRun(verdict: Record<string, unknown>): Promise<void> {
  await flush();
  if (timer) { clearInterval(timer); timer = undefined; }
  window.removeEventListener('pagehide', beaconFlush);
  if (!runId) return;
  try {
    const res = await post({ action: 'end', runId, verdict });
    if (!res.ok) console.error(`tv-test end failed [${res.status}]: ${await res.text()}`);
  } catch (err) {
    console.error('tv-test end failed:', err);
  }
}
