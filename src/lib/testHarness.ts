/**
 * testHarness.ts — phase plan + scoring for the TV Self-Test Lab.
 *
 * Each phase drives the REAL player through playerModes (no mocks), runs for a
 * fixed window, then its metrics are summarised and scored. The lowest score
 * among the preset phases wins and becomes the recommended configuration.
 */
import { applyPreset, setPlayerModes, type PlayerModes, type PresetName } from '@/lib/playerModes';
import { perfMetrics } from '@/lib/perfMetrics';

export type PhaseKind = 'preset' | 'website' | 'idle' | 'soak';

export interface TestPhase {
  id: string;
  label: string;
  kind: PhaseKind;
  /** Preset this phase is attributed to when scoring */
  preset: Exclude<PresetName, 'auto' | 'custom'>;
  patch?: Partial<PlayerModes>;
  /** Relative weight of the run window (multiplied by the profile base) */
  weight: number;
}

export interface PhaseResult {
  id: string;
  label: string;
  kind: PhaseKind;
  preset: string;
  seconds: number;
  failedSlides: number;
  errors: number;
  heapStartMb: number;
  heapEndMb: number;
  heapGrowthMbPerMin: number;
  idleEvents: number;
  score: number;
  metrics: ReturnType<typeof perfMetrics.getPhaseSummary>;
}

export type TestProfile = 'short' | 'full';

/** Base window per phase weight unit, in seconds. */
export const PROFILE_BASE: Record<TestProfile, number> = { short: 60, full: 180 };

const PHASES: TestPhase[] = [
  { id: 'tv_safe', label: 'TV Safe — baseline', kind: 'preset', preset: 'tv_safe', weight: 1 },
  {
    id: 'tv_safe_overlays', label: 'TV Safe + overlays', kind: 'preset', preset: 'tv_safe',
    patch: { overlays: true, progressBorder: true }, weight: 1,
  },
  { id: 'lite', label: 'Lite — fade + 1 preload', kind: 'preset', preset: 'lite', weight: 1 },
  { id: 'balanced', label: 'Balanced — TV assets + video preload', kind: 'preset', preset: 'balanced', weight: 1 },
  { id: 'full', label: 'Full — everything on', kind: 'preset', preset: 'full', weight: 1 },
  {
    id: 'web_screenshot', label: 'Websites as screenshots', kind: 'website', preset: 'lite',
    patch: { websiteMode: 'screenshot' }, weight: 0.5,
  },
  {
    id: 'web_iframe', label: 'Websites as live iframes', kind: 'website', preset: 'lite',
    patch: { websiteMode: 'iframe' }, weight: 0.5,
  },
  {
    id: 'idle_probe', label: 'Anti-sleep probe (no synthetic activity)', kind: 'idle', preset: 'tv_safe',
    patch: { antiSleep: false }, weight: 1.5,
  },
  { id: 'soak', label: 'Memory soak — winning preset', kind: 'soak', preset: 'tv_safe', weight: 2 },
];

/** Build the plan. Website phases are dropped when the playlist has no web slide. */
export function buildPlan(profile: TestProfile, hasWebsiteSlide: boolean): TestPhase[] {
  return PHASES.filter(p => (p.kind === 'website' ? hasWebsiteSlide : true));
}

export function phaseSeconds(phase: TestPhase, profile: TestProfile): number {
  return Math.round(PROFILE_BASE[profile] * phase.weight);
}

export function estimateTotalMinutes(plan: TestPhase[], profile: TestProfile): number {
  return Math.round(plan.reduce((sum, p) => sum + phaseSeconds(p, profile), 0) / 60);
}

/** Apply a phase's configuration to the live player. */
export function enterPhase(phase: TestPhase, patchOverride?: Partial<PlayerModes>) {
  applyPreset(phase.preset);
  const patch = { ...(phase.patch ?? {}), ...(patchOverride ?? {}) };
  if (Object.keys(patch).length > 0) setPlayerModes(patch);
  perfMetrics.reset();
}

/**
 * Lower is better. Combines responsiveness, dropped transitions, hard failures
 * and memory pressure into one comparable number.
 */
export function scorePhase(r: Omit<PhaseResult, 'score'>): number {
  return Math.round(
    r.metrics.switchP95 +
    r.metrics.decodeP95 * 0.5 +
    r.metrics.videoStartWorst * 0.25 +
    r.metrics.lateTransitions * 250 +
    r.failedSlides * 750 +
    r.errors * 500 +
    Math.max(0, r.heapGrowthMbPerMin) * 40 +
    Math.max(0, r.metrics.jsHeapPct - 60) * 20 +
    r.idleEvents * 400,
  );
}

export interface Verdict {
  winner: string | null;
  winnerLabel: string | null;
  winnerScore: number | null;
  warnings: string[];
  phases: PhaseResult[];
}

/** Pick the best preset phase and collect human-readable warnings. */
export function buildVerdict(results: PhaseResult[]): Verdict {
  const presetPhases = results.filter(r => r.kind === 'preset' && r.metrics.switchN > 0);
  const best = presetPhases.slice().sort((a, b) => a.score - b.score)[0] ?? null;

  const warnings: string[] = [];
  const totalFailed = results.reduce((s, r) => s + r.failedSlides, 0);
  if (totalFailed > 0) warnings.push(`${totalFailed} slide load failure(s) during the run`);

  const worstHeap = Math.max(0, ...results.map(r => r.metrics.jsHeapPct));
  if (worstHeap > 80) warnings.push(`Memory pressure peaked at ${worstHeap}% of the JS heap limit`);

  const drift = Math.max(0, ...results.map(r => r.heapGrowthMbPerMin));
  if (drift > 5) warnings.push(`Heap grew ~${drift.toFixed(1)} MB/min — possible leak`);

  const idle = results.find(r => r.kind === 'idle');
  if (idle && idle.idleEvents > 0) warnings.push('Screen went idle / screensaver triggered without synthetic activity — keep anti-sleep on');

  const errs = results.reduce((s, r) => s + r.errors, 0);
  if (errs > 0) warnings.push(`${errs} JavaScript error(s) captured`);

  const web = results.filter(r => r.kind === 'website');
  if (web.length === 2) {
    const [shot, frame] = [web.find(w => w.id === 'web_screenshot'), web.find(w => w.id === 'web_iframe')];
    if (shot && frame && frame.score > shot.score * 1.2) warnings.push('Live iframes performed clearly worse than screenshots for website slides');
  }

  return {
    winner: best?.id ?? null,
    winnerLabel: best?.label ?? null,
    winnerScore: best?.score ?? null,
    warnings,
    phases: results,
  };
}

export { PHASES };
