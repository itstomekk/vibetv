# VibeTV — Agent Brief

Use this document as the starting point whenever you work on this codebase. It explains what the project is, how it is structured, where the important URLs are, and how to talk to the REST API.

## What is VibeTV?

VibeTV is a digital-signage web application built for 16:9 displays, especially LG webOS TVs. It plays an ordered playlist of slides (images, videos, YouTube clips, websites, text) with a vintage broadcast-control-room aesthetic: dark charcoal backgrounds, neon accents, CRT scanlines, a scrolling ticker, clock, logo overlay, and a progress ribbon around the screen.

Key product traits:

- **Public by default.** TVs are reached by a slug URL. There is no token or login required on the player side.
- **Control room.** A web admin panel lets the owner create screens, upload media, build playlists, configure overlays, and choose player-mode presets tuned for Smart TVs.
- **Smart TV hardening.** Silent skip on broken media, video preloading, anti-sleep heartbeat, watchdog reloads, CSS-based progress ribbon (no SVG/canvas animation on the TV), and lightweight player presets (`tv_safe`, `lite`, `minimal`, `balanced`, `full`).

## Tech stack

- React 18 + Vite 5 + TypeScript 5 + Tailwind CSS v3 + shadcn/ui.
- Backend: Cloudflare Pages Functions (`functions/`, shared code in `server/`) on a D1 (SQLite) database. Moved off Lovable Cloud (Supabase) in December 2026.
- Audio: Tone.js for generative ambient audio modulated by Bitcoin mempool data.
- Media rendering: Canvas API for some WebOS-safe animations, `<img>` / `<video>` / `<iframe>` / screenshot fallback for slides.

## Important addresses

Single source of truth for the published origin: `src/lib/config.ts` → `PUBLISHED_ORIGIN`.

| Address | Value | Notes |
|---|---|---|
| Published origin | `https://vibetv.thebitcoindistrict.com` | Public-facing TV domain. |
| Player (TV) | `https://vibetv.thebitcoindistrict.com/s/{slug}` | What you put on the TV. |
| Preview | `https://vibetv.thebitcoindistrict.com/s/{slug}/preview` | Player with transport controls. |
| Test lab | `https://vibetv.thebitcoindistrict.com/s/{slug}/test` | Cycles player presets and records telemetry. |
| Admin dashboard | `https://vibetv.thebitcoindistrict.com/admin` | Login required. |
| API base | `{origin}/api/v1` | Create keys in Settings → API access. |
| MCP endpoint | `{origin}/api/mcp` | MCP server for AI assistants; same API key as the REST API. |

## Data model

| Table | What it represents |
|---|---|
| `channels` | A TV/screen. Has one slug, settings, overlays, and default slide duration. |
| `playlist_items` | A slide in a screen's playlist. Ordered by `order_index`. Types: `image`, `video`, `youtube`, `website`, `text`. |
| `media` | The user's uploaded media library (images/videos). Global to the user, referenced by slides via `media_id`. |
| `player_configs` | Per-channel runtime config: `autoReloadInterval`, `playerPreset`, and future TV-safe flags. |
| `api_keys` | SHA-256 hashes of API keys used by the REST API. Full keys are never stored. |

## How the player works

1. The TV opens `/s/{slug}`.
2. `Player.tsx` fetches the channel and its enabled slides.
3. Slides are played in `order_index` order, cross-faded, for their configured `duration` (seconds).
4. For videos, the duration defaults to the video length when uploaded.
5. Overlays (ticker, clock, logo, progress ribbon) are rendered on top.
6. If a slide fails to load or a video stalls, the player silently skips to the next slide after a timeout.
7. If the URL has `?mode=tv_safe|minimal|lite|balanced|full`, that preset overrides the saved `playerPreset`. Add `?a=a` or `?debug=1` to show a debug overlay with current slide, countdown, next slide, heap metrics, and decode times.

## REST API

Authentication: `Authorization: Bearer vtv_<key>`.

Create and revoke keys in the control room under **Settings → API access**. Only the SHA-256 hash of the key is stored, so the full key is shown exactly once after creation.

Base URL: `{origin}/api/v1`

### Endpoints

| Method | Path | Body / Query | Description |
|---|---|---|---|
| `GET` | `/screens` | — | List all screens owned by the key. |
| `POST` | `/screens` | `{ name, slug?, ...channelFields }` | Create a screen. |
| `GET` | `/screens/:slug` | — | Get a screen and all its slides. |
| `PATCH` | `/screens/:slug` | `{ anyChannelField }` | Update screen settings. |
| `DELETE` | `/screens/:slug` | — | Delete a screen. |
| `GET` | `/screens/:slug/slides` | — | List slides for a screen. |
| `POST` | `/screens/:slug/slides` | `{ title, type, url?, content?, duration?, notes?, enabled? }` | Add a slide. |
| `POST` | `/screens/:slug/slides/reorder` | `{ ids: [uuid, ...] }` | Reorder slides. |
| `PATCH` | `/slides/:id` | `{ title?, url?, duration?, enabled?, notes?, order_index? }` | Update a slide. |
| `DELETE` | `/slides/:id` | — | Delete a slide. |
| `GET` | `/media?type=image\|video&limit=50` | `type`, `limit` | List uploaded media library. |

All routes are scoped to the API key owner (`user_id`) and return `401` for missing, invalid, or revoked keys.

### Channel fields you can set

`name`, `slug`, `description`, `default_duration`, `transition_style`, `autoplay_videos`, `mute_videos`, `ticker_enabled`, `ticker_height`, `ticker_bg_color`, `ticker_bg_opacity`, `ticker_text`, `ticker_speed`, `ticker_font_family`, `ticker_mode`, `show_progress_border`, `progress_border_width`, `progress_border_color`, `logo_url`, `logo_max_width`, `logo_x`, `logo_y`, `logo_enabled`, `clock_enabled`, `clock_position`, `clock_show_blockheight`, `clock_font_family`, `clock_font_size`, `clock_color`, `clock_blockheight_font_size`, `clock_blockheight_color`.

### Slide types

`image`, `video`, `youtube`, `website`, `text`.

### Example curl

```bash
export VTV_KEY="vtv_..."
export API_BASE="https://vibetv.thebitcoindistrict.com/api/v1"

# List screens
curl -H "Authorization: Bearer $VTV_KEY" "$API_BASE/screens"

# Update ticker on a screen
curl -X PATCH -H "Authorization: Bearer $VTV_KEY" \
  -H "Content-Type: application/json" \
  -d '{"ticker_enabled":true,"ticker_text":"Welcome to VibeTV"}' \
  "$API_BASE/screens/duna"

# Add an image slide
curl -X POST -H "Authorization: Bearer $VTV_KEY" \
  -H "Content-Type: application/json" \
  -d '{"title":"Promo","type":"image","url":"https://example.com/promo.jpg","duration":15}' \
  "$API_BASE/screens/duna/slides"

# Reorder slides
curl -X POST -H "Authorization: Bearer $VTV_KEY" \
  -H "Content-Type: application/json" \
  -d '{"ids":["uuid-1","uuid-2","uuid-3"]}' \
  "$API_BASE/screens/duna/slides/reorder"
```

## Critical quirks & constraints

1. **`logo_max_width` is height in the UI.** The database column is named `logo_max_width`, but `LogoOverlay.tsx` uses it as `maxHeight` with `width: auto`. Do not rename or migrate the column without also changing the renderer.
2. **Uploads auto-detect video duration.** Multi-file upload and drag-and-drop are supported. Videos get their slide duration set to the video length when the browser can read it.
3. **Website slides may fall back to screenshots.** If an iframe is blocked by `X-Frame-Options`, the player shows a screenshot of the URL instead (via `buildScreenshotUrl`).
4. **Standalone player entry.** `player.html` + `src/player.tsx` is the TV-optimized bundle (~0.31 kB). The main app shell is not used on the TV.
5. **Player mode presets.** `tv_safe` is the conservative default for LG webOS; `lite` was the fastest preset in telemetry tests. `minimal` disables most overlays; `full` enables everything.
6. **Debug URLs.** Append `?a=a` or `?debug=1` to any player URL for live diagnostics.
7. **No anonymous sign-ups.** Login is an emailed one-time link (known accounts and `allowed_admin_emails` only) or the admin password. Public player URLs do not require auth.
8. **Uploads are capped at 1.5 MB** (stored in D1; R2 is not enabled). Images are downscaled in the browser; larger videos must be added by URL.

## Files agents usually touch

- `src/pages/Player.tsx` — TV player core.
- `src/pages/ScreenAdmin.tsx` — per-screen control room (large; due for refactor into sub-components).
- `src/components/player/` — overlays, slide renderer, progress border, ticker, clock, logo.
- `src/lib/config.ts` — published origin.
- `functions/api/v1/[[path]].ts` — REST API.
- `functions/api/mcp.ts` — MCP server.
- `functions/api/db.ts` + `server/db.ts` — table access for the browser, with the per-table access rules.
- `src/integrations/supabase/client.ts` — the small Supabase-compatible client the pages use.

## When in doubt

- Read `src/lib/config.ts` for the canonical origin.
- Read `functions/api/v1/[[path]].ts` for the exact API contract.
- Read `src/components/player/SlideRenderer.tsx` for media loading/fallback logic.
- Read `src/pages/Player.tsx` for the player loop and presets.
