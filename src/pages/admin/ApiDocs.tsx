/**
 * ApiDocs.tsx — In-app documentation for the VibeTV REST API.
 *
 * This page mirrors AGENTS.md at repo root so the user can read the API
 * contract and project overview from inside the control room.
 */
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { BookOpen, Terminal, Globe, KeyRound, Copy, AlertTriangle } from 'lucide-react';
import { PUBLISHED_ORIGIN } from '@/lib/config';

const API_BASE = `${window.location.origin}/api/v1`;
const MCP_BASE = `${window.location.origin}/api/mcp`;

const endpoints = [
  { method: 'GET', path: '/screens', desc: 'List all screens owned by the key.' },
  { method: 'POST', path: '/screens', desc: 'Create a screen: { name, slug?, ...channelFields }.' },
  { method: 'GET', path: '/screens/:slug', desc: 'Get a screen and all its slides.' },
  { method: 'PATCH', path: '/screens/:slug', desc: 'Update any channel field (ticker, clock, logo, durations, border, etc.).' },
  { method: 'DELETE', path: '/screens/:slug', desc: 'Delete a screen.' },
  { method: 'GET', path: '/screens/:slug/slides', desc: 'List slides for a screen.' },
  { method: 'POST', path: '/screens/:slug/slides', desc: 'Add a slide: { title, type, url|content, duration?, notes?, enabled? }.' },
  { method: 'POST', path: '/screens/:slug/slides/reorder', desc: 'Reorder slides: { ids: [uuid, ...] }.' },
  { method: 'PATCH', path: '/slides/:id', desc: 'Update a slide.' },
  { method: 'DELETE', path: '/slides/:id', desc: 'Delete a slide.' },
  { method: 'GET', path: '/media?type=image|video&limit=50', desc: 'List uploaded media library.' },
];

const channelFields = [
  'name', 'slug', 'description', 'default_duration', 'transition_style', 'autoplay_videos', 'mute_videos',
  'ticker_enabled', 'ticker_height', 'ticker_bg_color', 'ticker_bg_opacity', 'ticker_text', 'ticker_speed',
  'ticker_font_family', 'ticker_mode', 'show_progress_border', 'progress_border_width', 'progress_border_color',
  'logo_url', 'logo_max_width', 'logo_x', 'logo_y', 'logo_enabled', 'clock_enabled', 'clock_position',
  'clock_show_blockheight', 'clock_font_family', 'clock_font_size', 'clock_color', 'clock_blockheight_font_size',
  'clock_blockheight_color',
];

const copy = (text: string) => {
  navigator.clipboard.writeText(text);
  toast.success('Copied');
};

export default function ApiDocs() {
  return (
    <div className="space-y-6 animate-fade-in max-w-3xl">
      <div>
        <h1 className="text-2xl font-bold">API & Agent Docs</h1>
        <p className="text-muted-foreground text-sm mt-1">
          How to control VibeTV programmatically, and what every agent should know about this project.
        </p>
      </div>

      <Card className="border-primary/20">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Globe className="w-4 h-4 text-primary" />
            Project overview
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-muted-foreground">
          <p>
            <strong className="text-foreground">VibeTV</strong> is digital signage for 16:9 displays, especially LG webOS TVs. It is a React + Vite + TypeScript SPA on Cloudflare Pages, with Pages Functions and a D1 database as the backend.
          </p>
          <p>
            TVs are public by slug — no player-side login. The admin control room (this app) is authenticated.
          </p>
          <p>
            Aesthetic: dark charcoal, neon accents, CRT scanlines, vintage broadcast control room. Core features: playlists, ticker, clock, logo overlay, progress ribbon, ambient audio, and Smart TV resilience (silent skip, preloading, anti-sleep, watchdog reloads, CSS ribbon).
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-primary" />
            Addresses
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {[
            { label: 'Published origin', value: PUBLISHED_ORIGIN },
            { label: 'Player URL', value: `${PUBLISHED_ORIGIN}/s/{slug}` },
            { label: 'Preview URL', value: `${PUBLISHED_ORIGIN}/s/{slug}/preview` },
            { label: 'Test lab', value: `${PUBLISHED_ORIGIN}/s/{slug}/test` },
            { label: 'API base', value: API_BASE },
            { label: 'MCP endpoint', value: MCP_BASE },
          ].map((item) => (
            <div key={item.label} className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-xs text-muted-foreground">{item.label}</span>
                <Button variant="ghost" size="sm" className="h-6 px-2" onClick={() => copy(item.value)}>
                  <Copy className="w-3 h-3" />
                </Button>
              </div>
              <code className="text-xs font-mono block break-all rounded bg-muted px-2 py-1.5">{item.value}</code>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-primary" />
            Authentication
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-muted-foreground">
          <p>
            Send an <code className="text-xs font-mono">Authorization</code> header with a key created in <strong className="text-foreground">Settings → API access</strong>.
          </p>
          <code className="block text-xs font-mono rounded bg-muted px-3 py-2">
            Authorization: Bearer vtv_&lt;key&gt;
          </code>
          <p>
            Only the SHA-256 hash of the key is stored. The full key is shown exactly once after creation. Revoked keys return 401 immediately.
          </p>
          <p>
            The MCP endpoint (Streamable HTTP) takes the same key in the same header. Tools: <code className="text-xs font-mono">list_screens</code>, <code className="text-xs font-mono">get_playlist</code>, <code className="text-xs font-mono">add_slide</code>, <code className="text-xs font-mono">update_ticker</code>, <code className="text-xs font-mono">list_media</code>.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Terminal className="w-4 h-4 text-primary" />
            Endpoints
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {endpoints.map((ep) => (
            <div key={ep.path + ep.method} className="flex items-start gap-3 text-sm rounded-lg border border-border p-2.5">
              <span className={`
                text-[10px] font-mono font-bold px-1.5 py-0.5 rounded shrink-0 mt-0.5
                ${ep.method === 'GET' ? 'bg-blue-500/10 text-blue-400' : ''}
                ${ep.method === 'POST' ? 'bg-green-500/10 text-green-400' : ''}
                ${ep.method === 'PATCH' ? 'bg-yellow-500/10 text-yellow-400' : ''}
                ${ep.method === 'DELETE' ? 'bg-red-500/10 text-red-400' : ''}
              `}>
                {ep.method}
              </span>
              <div className="min-w-0">
                <code className="text-xs font-mono block break-all">{ep.path}</code>
                <p className="text-xs text-muted-foreground mt-0.5">{ep.desc}</p>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Terminal className="w-4 h-4 text-primary" />
            Example curl
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <pre className="text-[11px] font-mono overflow-x-auto whitespace-pre rounded bg-muted p-3">
{`export VTV_KEY="vtv_..."
export API_BASE="${API_BASE}"

# List screens
curl -H "Authorization: Bearer $VTV_KEY" "$API_BASE/screens"

# Update ticker
curl -X PATCH -H "Authorization: Bearer $VTV_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"ticker_enabled":true,"ticker_text":"Welcome to VibeTV"}' \\
  "$API_BASE/screens/duna"

# Add an image slide
curl -X POST -H "Authorization: Bearer $VTV_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"title":"Promo","type":"image","url":"https://example.com/promo.jpg","duration":15}' \\
  "$API_BASE/screens/duna/slides"

# Reorder slides
curl -X POST -H "Authorization: Bearer $VTV_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"ids":["uuid-1","uuid-2","uuid-3"]}' \\
  "$API_BASE/screens/duna/slides/reorder"`}
          </pre>
          <Button variant="outline" size="sm" onClick={() => copy(document.querySelector('pre')?.textContent || '')}>
            <Copy className="w-3.5 h-3.5 mr-2" />
            Copy examples
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-primary" />
            Quirks & constraints every agent must know
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-muted-foreground">
          <ul className="list-disc pl-5 space-y-1.5">
            <li><code className="text-xs font-mono">logo_max_width</code> is used as <strong className="text-foreground">height</strong> in the UI. Do not migrate the column.</li>
            <li>Uploads support multi-file select and drag-and-drop. Video slides default to the detected video length.</li>
            <li>Website slides blocked by <code className="text-xs font-mono">X-Frame-Options</code> fall back to a screenshot.</li>
            <li>Player URL presets: <code className="text-xs font-mono">?mode=tv_safe|minimal|lite|balanced|full</code>. Debug overlay: <code className="text-xs font-mono">?a=a</code> or <code className="text-xs font-mono">?debug=1</code>.</li>
            <li>Standalone TV entry is <code className="text-xs font-mono">player.html</code> / <code className="text-xs font-mono">src/player.tsx</code>; the main app shell is not used on the TV.</li>
            <li>Public player URLs require no auth. Admin routes require login.</li>
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-primary" />
            Channel fields you can patch
          </CardTitle>
        </CardHeader>
        <CardContent>
          <code className="text-[11px] font-mono block break-all rounded bg-muted p-3">
            {channelFields.join(', ')}
          </code>
        </CardContent>
      </Card>
    </div>
  );
}
