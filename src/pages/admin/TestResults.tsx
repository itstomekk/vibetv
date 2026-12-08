/**
 * TestResults.tsx — /admin/test-results
 *
 * Reads the telemetry produced by the TV Self-Test Lab (/s/:slug/test):
 * one row per run, with per-phase scores, memory growth, failures and idle
 * signals, plus the raw event log for a selected run.
 */
import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Activity, RefreshCw, ChevronRight, AlertTriangle } from 'lucide-react';
import { PUBLISHED_ORIGIN } from '@/lib/config';

interface Run {
  id: string;
  run_code: string;
  channel_id: string;
  profile: string;
  started_at: string;
  ended_at: string | null;
  device: any;
  verdict: any;
  channels?: { slug: string; name: string } | null;
}

interface Event {
  id: number;
  ts: string;
  phase: string | null;
  kind: string;
  payload: any;
}

const KIND_COLOR: Record<string, string> = {
  error: 'text-destructive',
  slide_failed: 'text-destructive',
  raf_gap: 'text-yellow-500',
  idle_signal: 'text-yellow-500',
  phase_result: 'text-primary',
};

export default function TestResults() {
  const [runs, setRuns] = useState<Run[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Run | null>(null);
  const [events, setEvents] = useState<Event[]>([]);
  const [slugs, setSlugs] = useState<string[]>([]);

  const load = async () => {
    setLoading(true);
    const [{ data: runRows }, { data: channels }] = await Promise.all([
      supabase.from('tv_test_runs').select('*, channels(slug, name)').order('started_at', { ascending: false }).limit(50),
      supabase.from('channels').select('slug').order('name'),
    ]);
    setRuns((runRows as unknown as Run[]) || []);
    setSlugs(((channels as { slug: string }[]) || []).map(c => c.slug));
    setLoading(false);
  };

  useEffect(() => { load(); }, []);

  const openRun = async (run: Run) => {
    setSelected(run);
    const { data } = await supabase.from('tv_test_events')
      .select('*').eq('run_id', run.id).order('ts').limit(1000);
    setEvents((data as unknown as Event[]) || []);
  };

  const phaseResults = (events.filter(e => e.kind === 'phase_result').map(e => e.payload) as any[]) || [];
  const playlistSnapshot = events.find(e => e.kind === 'run_start')?.payload?.playlist as
    | { enabled: number; disabled: number; byType: Record<string, number>; disabledTitles: string[] }
    | undefined;


  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Activity className="w-5 h-5 text-primary" /> TV Tests
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Diagnostics uploaded by TVs running the self-test lab.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={load}>
          <RefreshCw className="w-4 h-4 mr-2" /> Refresh
        </Button>
      </div>

      {slugs.length > 0 && (
        <Card>
          <CardContent className="p-4 space-y-2">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Start a test on a TV</p>
            <div className="flex flex-wrap gap-2 font-mono text-xs">
              {slugs.map(s => (
                <span key={s} className="px-2 py-1 rounded bg-muted text-muted-foreground">
                  {PUBLISHED_ORIGIN}/s/{s}/test
                </span>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {loading ? (
        <p className="text-sm text-muted-foreground">Loading runs…</p>
      ) : runs.length === 0 ? (
        <Card><CardContent className="p-8 text-center text-sm text-muted-foreground">
          No test runs yet. Open a screen's <span className="font-mono">/test</span> address on the TV and press Start.
        </CardContent></Card>
      ) : (
        <div className="space-y-2">
          {runs.map(run => (
            <Card
              key={run.id}
              className={`cursor-pointer transition-colors ${selected?.id === run.id ? 'border-primary/50' : ''}`}
              onClick={() => openRun(run)}
            >
              <CardContent className="p-4 flex items-center gap-4">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <span className="font-mono text-primary">{run.run_code}</span>
                    <span className="text-muted-foreground">·</span>
                    <span>{run.channels?.slug || '—'}</span>
                    <span className="text-xs px-1.5 py-0.5 rounded bg-muted text-muted-foreground">{run.profile}</span>
                    <span className={`text-xs ${run.ended_at ? 'text-green-500' : 'text-yellow-500'}`}>
                      {run.ended_at ? 'complete' : 'running'}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1 truncate">
                    {new Date(run.started_at).toLocaleString()}
                    {run.device?.userAgent ? ` · ${String(run.device.userAgent).slice(0, 70)}` : ''}
                  </p>
                  {run.verdict?.winnerLabel && (
                    <p className="text-xs mt-1">
                      Best mode: <span className="text-primary">{run.verdict.winnerLabel}</span>
                      {run.verdict.warnings?.length ? (
                        <span className="text-yellow-500 ml-2 inline-flex items-center gap-1">
                          <AlertTriangle className="w-3 h-3" /> {run.verdict.warnings.length} warning(s)
                        </span>
                      ) : null}
                    </p>
                  )}
                </div>
                <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {selected && (
        <Card>
          <CardContent className="p-4 space-y-5">
            <h2 className="text-lg font-semibold font-mono">{selected.run_code} details</h2>

            {playlistSnapshot && (
              <div className="text-xs text-muted-foreground space-y-1">
                <p>
                  Playlist at start: <span className="text-foreground font-mono">{playlistSnapshot.enabled} playing</span>
                  {playlistSnapshot.disabled > 0 && <> · <span className="text-yellow-500 font-mono">{playlistSnapshot.disabled} switched off</span></>}
                  {' · '}
                  {Object.entries(playlistSnapshot.byType || {}).map(([t, n]) => `${n} ${t}`).join(', ')}
                </p>
                {playlistSnapshot.disabledTitles?.length > 0 && (
                  <p className="truncate">Off: {playlistSnapshot.disabledTitles.join(', ')}</p>
                )}
              </div>
            )}

            {selected.verdict?.warnings?.length > 0 && (
              <ul className="text-xs text-yellow-500 list-disc pl-5 space-y-1">
                {selected.verdict.warnings.map((w: string, i: number) => <li key={i}>{w}</li>)}
              </ul>
            )}


            {phaseResults.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="text-muted-foreground">
                    <tr className="text-left">
                      <th className="py-1 pr-3">Phase</th><th className="pr-3">Score</th><th className="pr-3">Switch p95</th>
                      <th className="pr-3">Decode p95</th><th className="pr-3">Late</th><th className="pr-3">Failed</th>
                      <th className="pr-3">Errors</th><th className="pr-3">Heap</th><th className="pr-3">Growth</th><th>Idle</th>
                    </tr>
                  </thead>
                  <tbody className="font-mono">
                    {phaseResults.map((r, i) => (
                      <tr key={i} className="border-t border-border">
                        <td className="py-1 pr-3">{r.label}</td>
                        <td className="pr-3" style={{ color: r.id === selected.verdict?.winner ? 'hsl(var(--primary))' : undefined }}>{r.score}</td>
                        <td className="pr-3">{r.metrics?.switchP95}ms</td>
                        <td className="pr-3">{r.metrics?.decodeP95}ms</td>
                        <td className="pr-3">{r.metrics?.lateTransitions}</td>
                        <td className="pr-3">{r.failedSlides}</td>
                        <td className="pr-3">{r.errors}</td>
                        <td className="pr-3">{r.heapEndMb}MB ({r.metrics?.jsHeapPct}%)</td>
                        <td className="pr-3">{r.heapGrowthMbPerMin}MB/min</td>
                        <td>{r.idleEvents}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div>
              <p className="text-xs uppercase tracking-wide text-muted-foreground mb-2">Event log ({events.length})</p>
              <div className="max-h-96 overflow-auto rounded border border-border divide-y divide-border font-mono text-[11px]">
                {events.map(e => (
                  <div key={e.id} className="px-2 py-1 flex gap-2">
                    <span className="text-muted-foreground shrink-0">{new Date(e.ts).toLocaleTimeString()}</span>
                    <span className="text-muted-foreground shrink-0 w-24 truncate">{e.phase || '—'}</span>
                    <span className={`shrink-0 w-28 ${KIND_COLOR[e.kind] || 'text-foreground'}`}>{e.kind}</span>
                    <span className="text-muted-foreground truncate">{JSON.stringify(e.payload)}</span>
                  </div>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
