/**
 * TvTest.tsx — TV Self-Test Lab, served at /s/:slug/test
 *
 * Open on the TV, press Start, walk away. The page drives the real player
 * through a sequence of display modes, measures how the TV copes with each,
 * and streams every metric / error / idle signal to the backend so the results
 * can be read later from the Control Room.
 *
 * Intentionally dependency-light (no shadcn/Radix) so it can ship inside the
 * lightweight player bundle.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import Player from '@/pages/Player';
import { perfMetrics } from '@/lib/perfMetrics';
import { resetPlayerModes, applyPreset, isWebOS } from '@/lib/playerModes';
import {
  buildPlan, phaseSeconds, estimateTotalMinutes, enterPhase, scorePhase, buildVerdict,
  type PhaseResult, type TestPhase, type TestProfile, type Verdict,
} from '@/lib/testHarness';
import * as logger from '@/lib/testLogger';

type Stage = 'idle' | 'starting' | 'running' | 'done';

const GOLD = '#D4A843';

export default function TvTest() {
  const { slug } = useParams();
  const [stage, setStage] = useState<Stage>('idle');
  const [profile, setProfile] = useState<TestProfile>('short');
  const [plan, setPlan] = useState<TestPhase[]>([]);
  const [phaseIndex, setPhaseIndex] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [results, setResults] = useState<PhaseResult[]>([]);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [errorCount, setErrorCount] = useState(0);
  const [slideInfo, setSlideInfo] = useState<{ title: string; index: number; total: number } | null>(null);

  const failedRef = useRef(0);
  const phaseErrorsRef = useRef(0);
  const idleEventsRef = useRef(0);
  const heapStartRef = useRef(0);
  const phaseStartRef = useRef(0);
  const resultsRef = useRef<PhaseResult[]>([]);
  const finishedRef = useRef(false);

  const previewPlan = buildPlan(profile, true);

  /** Sensors: JS errors, idle/screensaver signals, rAF gaps. */
  useEffect(() => {
    if (stage !== 'running') return;

    const onError = (e: ErrorEvent) => {
      phaseErrorsRef.current++;
      setErrorCount(c => c + 1);
      logger.log('error', { message: e.message, source: e.filename, line: e.lineno, stack: e.error?.stack?.slice(0, 800) });
    };
    const onRejection = (e: PromiseRejectionEvent) => {
      phaseErrorsRef.current++;
      setErrorCount(c => c + 1);
      logger.log('error', { message: `unhandledrejection: ${String(e.reason).slice(0, 400)}` });
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        idleEventsRef.current++;
        logger.log('idle_signal', { reason: 'visibility_hidden' });
      } else {
        logger.log('idle_signal', { reason: 'visibility_visible' });
      }
    };

    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    document.addEventListener('visibilitychange', onVisibility);

    // rAF gap detector. Our own telemetry upload costs ~3s of main thread on
    // this TV, which used to be logged as an idle/screensaver event in every
    // phase. Gaps that land right after a flush are recorded but never counted
    // as idle, and only gaps beyond 5s count as a real idle signal.
    let last = performance.now();
    let raf = 0;
    const tick = () => {
      const now = performance.now();
      const gap = now - last;
      const nearFlush = logger.msSinceFlush() < gap + 1500;
      if (gap > 2000) {
        if (gap > 5000 && !nearFlush) {
          idleEventsRef.current++;
          logger.log('idle_signal', { reason: 'raf_gap', gapMs: Math.round(gap) });
        } else {
          logger.log('raf_gap', { gapMs: Math.round(gap), duringUpload: nearFlush });
        }
      } else if (gap > 500) {
        logger.log('frame_stall', { gapMs: Math.round(gap) });
      }
      last = now;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);


    // periodic heap sample
    const heap = setInterval(() => {
      const s = perfMetrics.getSnapshot();
      logger.log('heap', { usedMb: s.jsHeapMb, limitMb: s.jsHeapLimitMb, pct: s.jsHeapPct });
    }, 20000);

    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
      document.removeEventListener('visibilitychange', onVisibility);
      cancelAnimationFrame(raf);
      clearInterval(heap);
    };
  }, [stage]);

  const start = useCallback(async (chosen: TestProfile) => {
    if (!slug) { setErrorMsg('Missing screen address'); return; }
    setProfile(chosen);
    setStage('starting');

    // Snapshot of what will actually rotate, so a report can never imply the
    // whole playlist ran when disabled slides were sitting it out.
    let hasWebsite = false;
    let playlist: { enabled: number; disabled: number; byType: Record<string, number>; disabledTitles: string[] } | null = null;
    const { data: channel } = await supabase.from('channels').select('id').eq('slug', slug).maybeSingle();
    if (channel) {
      const { data: rows } = await supabase.from('playlist_items')
        .select('type, enabled, title').eq('channel_id', channel.id);
      const all: { type: string; enabled: boolean; title: string }[] = rows || [];
      const active = all.filter(r => r.enabled);
      hasWebsite = active.some(t => t.type === 'website' || t.type === 'screenshot');
      playlist = {
        enabled: active.length,
        disabled: all.length - active.length,
        byType: active.reduce<Record<string, number>>((acc, r) => {
          acc[r.type] = (acc[r.type] || 0) + 1;
          return acc;
        }, {}),
        disabledTitles: all.filter(r => !r.enabled).map(r => r.title).slice(0, 20),
      };
    }

    const ok = await logger.startRun(slug, chosen);
    if (!ok) { setErrorMsg('Could not reach the logging service — check the TV network.'); setStage('idle'); return; }

    const newPlan = buildPlan(chosen, hasWebsite);
    logger.log('run_start', { slug, profile: chosen, webOS: isWebOS(), phases: newPlan.map(p => p.id), playlist });


    resultsRef.current = [];
    finishedRef.current = false;
    setResults([]);
    setVerdict(null);
    setErrorCount(0);
    setPlan(newPlan);
    setPhaseIndex(0);
    setStage('running');

    try { await document.documentElement.requestFullscreen?.(); } catch { /* TV may refuse */ }
  }, [slug]);

  /** Phase driver: configure, run for the window, summarise, move on. */
  useEffect(() => {
    if (stage !== 'running' || plan.length === 0) return;
    const phase = plan[phaseIndex];
    if (!phase) return;

    const seconds = phaseSeconds(phase, profile);

    // The soak phase replays whichever preset scored best so far.
    if (phase.kind === 'soak') {
      const best = resultsRef.current.filter(r => r.kind === 'preset').sort((a, b) => a.score - b.score)[0];
      const winnerPhase = best ? plan.find(p => p.id === best.id) : undefined;
      if (winnerPhase) enterPhase(winnerPhase);
      else enterPhase(phase);
    } else {
      enterPhase(phase);
    }

    logger.setPhase(phase.id);
    failedRef.current = 0;
    phaseErrorsRef.current = 0;
    idleEventsRef.current = 0;
    heapStartRef.current = perfMetrics.getSnapshot().jsHeapMb;
    phaseStartRef.current = Date.now();
    setSecondsLeft(seconds);
    logger.log('phase_start', { id: phase.id, label: phase.label, seconds });

    const countdown = setInterval(() => setSecondsLeft(s => Math.max(0, s - 1)), 1000);

    const done = setTimeout(() => {
      const metrics = perfMetrics.getPhaseSummary();
      const elapsedMin = Math.max(0.1, (Date.now() - phaseStartRef.current) / 60000);
      const base: Omit<PhaseResult, 'score'> = {
        id: phase.id,
        label: phase.label,
        kind: phase.kind,
        preset: phase.preset,
        seconds,
        failedSlides: failedRef.current,
        errors: phaseErrorsRef.current,
        heapStartMb: heapStartRef.current,
        heapEndMb: metrics.jsHeapMb,
        heapGrowthMbPerMin: Number(((metrics.jsHeapMb - heapStartRef.current) / elapsedMin).toFixed(2)),
        idleEvents: idleEventsRef.current,
        metrics,
      };
      const result: PhaseResult = { ...base, score: scorePhase(base) };
      resultsRef.current = [...resultsRef.current, result];
      setResults(resultsRef.current);
      logger.log('phase_result', result as unknown as Record<string, unknown>);
      void logger.flush();

      if (phaseIndex + 1 < plan.length) setPhaseIndex(i => i + 1);
      else if (!finishedRef.current) {
        finishedRef.current = true;
        const v = buildVerdict(resultsRef.current);
        setVerdict(v);
        logger.setPhase('');
        logger.log('run_end', v as unknown as Record<string, unknown>);
        void logger.endRun(v as unknown as Record<string, unknown>);
        resetPlayerModes();
        setStage('done');
      }
    }, seconds * 1000);

    return () => { clearInterval(countdown); clearTimeout(done); };
  }, [stage, plan, phaseIndex, profile]);

  const onSlideFailed = useCallback((slideId: string) => {
    failedRef.current++;
    logger.log('slide_failed', { slideId });
  }, []);

  const onSlideChange = useCallback((info: { index: number; total: number; title: string; type: string; duration: number }) => {
    setSlideInfo({ title: info.title, index: info.index, total: info.total });
    logger.log('slide', info as unknown as Record<string, unknown>);
  }, []);

  // ---------------- UI ----------------

  if (stage === 'idle' || stage === 'starting') {
    const mins = estimateTotalMinutes(previewPlan, profile);
    return (
      <div className="h-screen w-screen bg-black text-white flex items-center justify-center p-8 select-none">
        <div className="max-w-2xl w-full text-center font-mono">
          <div className="text-xs tracking-[0.3em] mb-2" style={{ color: GOLD }}>VIBETV DIAGNOSTICS</div>
          <h1 className="text-3xl mb-4">TV Self-Test Lab</h1>
          <p className="text-sm text-gray-400 mb-8 leading-relaxed">
            This plays your screen "{slug}" through every display mode, measures lag, memory and
            screensaver behaviour, and uploads the results. Leave the TV alone until it finishes.
          </p>

          <div className="flex gap-3 justify-center mb-8">
            {(['short', 'full'] as TestProfile[]).map(p => (
              <button
                key={p}
                onClick={() => setProfile(p)}
                className="px-4 py-2 rounded border text-sm"
                style={{
                  borderColor: profile === p ? GOLD : '#444',
                  color: profile === p ? GOLD : '#aaa',
                  background: profile === p ? 'rgba(212,168,67,0.1)' : 'transparent',
                }}
              >
                {p === 'short' ? 'Short run' : 'Full run'} · ~{estimateTotalMinutes(buildPlan(p, true), p)} min
              </button>
            ))}
          </div>

          <button
            autoFocus
            disabled={stage === 'starting'}
            onClick={() => void start(profile)}
            className="px-10 py-4 rounded-lg text-xl font-bold tracking-wide disabled:opacity-50"
            style={{ background: GOLD, color: '#111' }}
          >
            {stage === 'starting' ? 'Preparing…' : '▶ START TEST'}
          </button>

          <div className="mt-6 text-xs text-gray-500">
            {previewPlan.length} phases · ~{mins} min · results appear in the Control Room
          </div>
          {errorMsg && <div className="mt-4 text-sm text-red-500">{errorMsg}</div>}
        </div>
      </div>
    );
  }

  if (stage === 'done' && verdict) {
    return (
      <div className="h-screen w-screen bg-black text-white overflow-auto p-8 font-mono select-none">
        <div className="max-w-4xl mx-auto">
          <div className="text-xs tracking-[0.3em] mb-1" style={{ color: GOLD }}>TEST COMPLETE</div>
          <h1 className="text-2xl mb-1">Run {logger.getRunCode() ?? '—'}</h1>
          <p className="text-sm text-gray-400 mb-6">Screen: {slug} · {results.length} phases</p>

          <div className="border rounded p-4 mb-6" style={{ borderColor: GOLD }}>
            <div className="text-sm text-gray-400">Recommended mode</div>
            <div className="text-xl" style={{ color: GOLD }}>{verdict.winnerLabel ?? 'inconclusive'}</div>
            {verdict.winnerScore !== null && (
              <div className="text-xs text-gray-500 mt-1">score {verdict.winnerScore} (lower is better)</div>
            )}
            {verdict.winner && (
              <button
                onClick={() => { const p = plan.find(x => x.id === verdict.winner); if (p) applyPreset(p.preset); }}
                className="mt-3 px-3 py-1.5 text-xs rounded border"
                style={{ borderColor: GOLD, color: GOLD }}
              >
                Apply on this TV now
              </button>
            )}
          </div>

          {verdict.warnings.length > 0 && (
            <div className="mb-6">
              <div className="text-sm mb-2 text-red-400">Warnings</div>
              <ul className="text-xs text-red-300 space-y-1 list-disc pl-5">
                {verdict.warnings.map((w, i) => <li key={i}>{w}</li>)}
              </ul>
            </div>
          )}

          <table className="w-full text-xs">
            <thead className="text-gray-500">
              <tr className="text-left">
                <th className="py-1">Phase</th><th>Score</th><th>Switch p95</th><th>Decode p95</th>
                <th>Late</th><th>Failed</th><th>Heap</th><th>Idle</th>
              </tr>
            </thead>
            <tbody>
              {results.map(r => (
                <tr key={r.id} className="border-t border-gray-800">
                  <td className="py-1 pr-2">{r.label}</td>
                  <td style={{ color: r.id === verdict.winner ? GOLD : undefined }}>{r.score}</td>
                  <td>{r.metrics.switchP95}ms</td>
                  <td>{r.metrics.decodeP95}ms</td>
                  <td>{r.metrics.lateTransitions}</td>
                  <td>{r.failedSlides}</td>
                  <td>{r.heapEndMb}MB ({r.metrics.jsHeapPct}%)</td>
                  <td>{r.idleEvents}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <button
            onClick={() => { setStage('idle'); setResults([]); setVerdict(null); }}
            className="mt-8 px-4 py-2 text-sm rounded border border-gray-600 text-gray-300"
          >
            Run again
          </button>
        </div>
      </div>
    );
  }

  const phase = plan[phaseIndex];

  return (
    <div className="h-screen w-screen bg-black relative overflow-hidden">
      <Player slugOverride={slug} testMode onSlideFailed={onSlideFailed} onSlideChange={onSlideChange} />

      {/* Status strip */}
      <div
        className="absolute left-0 right-0 bottom-0 px-4 py-2 font-mono text-xs flex items-center gap-4"
        style={{ zIndex: 70, background: 'rgba(0,0,0,0.8)', color: GOLD }}
      >
        <span>TEST {phaseIndex + 1}/{plan.length}</span>
        <span className="text-white">{phase?.label}</span>
        <span>{secondsLeft}s left</span>
        {slideInfo && <span className="text-gray-400">slide {slideInfo.index + 1}/{slideInfo.total} · {slideInfo.title}</span>}
        <span className="ml-auto" style={{ color: errorCount > 0 ? '#f87171' : '#4ade80' }}>
          errors: {errorCount}
        </span>
        <span className="text-gray-500">run {logger.getRunCode() ?? '…'}</span>
      </div>
    </div>
  );
}
