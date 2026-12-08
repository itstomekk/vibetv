/**
 * Downloads.tsx — /s/:slug/downloads
 *
 * Public table of every media asset used by a screen's playlist, with direct
 * links (open / copy / download). Read-only, no auth (matches the open-access
 * model of the player).
 */
import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { Download, Copy, ExternalLink, ArrowLeft, Tv } from 'lucide-react';

interface Row {
  id: string;
  order_index: number;
  type: string;
  title: string | null;
  url: string | null;
  duration: number | null;
  enabled: boolean;
}

export default function Downloads() {
  const { slug } = useParams<{ slug: string }>();
  const [channelName, setChannelName] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!slug) return;
    const load = async () => {
      const { data: channel } = await supabase
        .from('channels')
        .select('id, name')
        .eq('slug', slug)
        .maybeSingle();
      if (!channel) {
        setLoading(false);
        return;
      }
      setChannelName(channel.name);
      const { data } = await supabase
        .from('playlist_items')
        .select('id, order_index, type, title, url, duration, enabled')
        .eq('channel_id', channel.id)
        .order('order_index');
      setRows((data as Row[]) ?? []);
      setLoading(false);
    };
    load();
  }, [slug]);

  const copy = (url: string) => {
    navigator.clipboard.writeText(url);
    toast.success('Direct link copied');
  };

  const downloadable = rows.filter((r) => r.type === 'image' || r.type === 'video');

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="max-w-5xl mx-auto px-6 py-10 space-y-8">
        <header className="space-y-3">
          <Link to="/" className="inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-primary">
            <ArrowLeft className="w-3 h-3" /> Monitor wall
          </Link>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Tv className="w-5 h-5 text-primary" />
            {channelName || slug} — media downloads
          </h1>
          <p className="text-sm text-muted-foreground">
            Direct file links for every slide in this screen's playlist. Right-click → Save as, or use the download button.
          </p>
        </header>

        {loading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          <div className="border border-border rounded-lg overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="text-left p-3 w-10">#</th>
                  <th className="text-left p-3">File</th>
                  <th className="text-left p-3 w-24">Type</th>
                  <th className="text-left p-3 w-20">Slide</th>
                  <th className="text-left p-3 w-24">State</th>
                  <th className="text-right p-3 w-32">Direct link</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.id} className="border-t border-border/60">
                    <td className="p-3 font-mono text-muted-foreground">{i + 1}</td>
                    <td className="p-3 break-all">{r.title || 'Untitled'}</td>
                    <td className="p-3 text-muted-foreground">{r.type}</td>
                    <td className="p-3 font-mono text-muted-foreground">{r.duration ?? '—'}s</td>
                    <td className="p-3">
                      <span className={r.enabled ? 'text-primary' : 'text-muted-foreground'}>
                        {r.enabled ? 'live' : 'off'}
                      </span>
                    </td>
                    <td className="p-3">
                      <div className="flex items-center justify-end gap-2">
                        {r.url && (
                          <>
                            <button onClick={() => copy(r.url!)} title="Copy direct link" className="p-1.5 rounded border border-border hover:border-primary">
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                            <a href={r.url} target="_blank" rel="noreferrer" title="Open" className="p-1.5 rounded border border-border hover:border-primary">
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                            {(r.type === 'image' || r.type === 'video') && (
                              <a href={r.url} download title="Download" className="p-1.5 rounded border border-border hover:border-primary">
                                <Download className="w-3.5 h-3.5" />
                              </a>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!loading && (
          <p className="text-xs text-muted-foreground">
            {downloadable.length} downloadable files · {rows.length - downloadable.length} website/embed slides (no file to download)
          </p>
        )}
      </div>
    </div>
  );
}
