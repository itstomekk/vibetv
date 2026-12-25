# VibeTV: development notes

React 18 + Vite 5 + TypeScript + Tailwind/shadcn, deployed to Cloudflare Pages with Pages Functions and one
D1 (SQLite) database. Moved off Lovable Cloud (Supabase) in December 2026; see [HANDOFF.md](HANDOFF.md).

## Layout

| Path | What |
|---|---|
| `index.html`, `src/main.tsx` | Main app: home, player, control room |
| `player.html`, `src/player.tsx` | Lightweight TV-only bundle (no admin code) |
| `src/integrations/supabase/client.ts` | Small Supabase-compatible client: `from().select().eq()...`, `storage`, `auth`, all mapped to `/api/*` |
| `functions/api/*` | Pages Functions (the backend) |
| `server/` | Code shared by the functions: helpers, table rules (`db.ts`), generated column kinds (`schema.ts`), REST/MCP logic (`api.ts`) |
| `db/schema.sql` | D1 schema (16 tables from Lovable + `login_tokens`, `files`, `rate_limits`) |
| `public/media/` | Files copied from the old Supabase `media` bucket (each under 25 MiB) |

## API

| Route | Auth | Purpose |
|---|---|---|
| `POST /api/db` | session cookie for writes | Table reads/writes for the browser client. Per-table rules in `server/db.ts` (`POLICY`): public read for channels, slides, media, player configs, synth presets; owner-only for the rest; writes only by the owner. Secret columns (`api_keys.key_hash`, token columns) are never returned. |
| `GET /api/auth/me` | | Who is signed in |
| `POST /api/auth/request` | | `{email}` -> emails a one-time link (`allowed_admin_emails` only; same reply either way). 422 bad email, 429 rate limit |
| `GET /api/auth/verify?token=` | | Consumes the link, sets the session cookie, 302 to `/admin` |
| `POST /api/auth/password` | | `{password}` admin login as `ADMIN_USER_EMAIL` |
| `POST /api/auth/logout` | session | Deletes the server-side session row and clears the cookie |
| `POST /api/auth/logout-all` | session | Ends every session of the signed-in user |
| `GET /api/frameable?url=` | | Whether a site allows framing (X-Frame-Options, CSP frame-ancestors); website slides use it to pick iframe or screenshot |
| `PUT /api/storage/media/<uid>/<name>` | session | Upload (max 1.5 MB, stored in D1). `POST /api/storage/media/remove {paths}` deletes |
| `GET /api/files/<path>` | | Serves uploaded files (Range supported) |
| `POST /api/tv-test-ingest` | | TV self-test telemetry: `start`, `batch`, `end` |
| `/api/v1/...` | API key | REST API: screens, slides, reorder, media (see `functions/api/v1/[[path]].ts`) |
| `POST /api/mcp` | API key | MCP server (Streamable HTTP, JSON responses). Tools: `list_screens`, `get_playlist`, `add_slide`, `update_ticker`, `list_media` |

Cookie-authenticated writes are refused (403 `cross_site_request`) when `Origin` is another site or
`Sec-Fetch-Site` is `cross-site`.

API keys are created in the control room (Settings -> API access) and sent as `Authorization: Bearer ***
Only their SHA-256 hash is stored.

## Develop

```bash
npm ci
npm run dev                       # frontend only (API calls need the functions)
npm run build && npx --yes wrangler@4 pages dev dist   # frontend + functions + local D1
npx --yes wrangler@4 d1 execute vibetv --local --file db/schema.sql   # first time, local D1
npm test                          # vitest
npx tsc -p functions/tsconfig.json   # type-check the functions
```

## Deploy

Every push to `main` runs `.github/workflows/deploy.yml`: type-check, tests, build, `wrangler pages deploy`.
Repo secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`.

Manual: `npx --yes wrangler@4 pages deploy dist --project-name vibetv --branch main --commit-dirty=true`.

## Configuration

`wrangler.toml` binds D1 (`DB`) and sets `ADMIN_USER_EMAIL`. Pages secrets (names only):

- `SESSION_SECRET` (required): HMAC key for the session cookie. Sessions are also stored server side (`sessions`
  table, SHA-256 of the id) so logout really ends them.
- `ADMIN_PASSWORD` (required for password login).
- `RESEND_API_KEY`, `EMAIL_FROM` (optional): magic-link email through Resend. Without them the link is not sent
  (the function logs that it skipped) and the request still answers 200.

## Storage limits

R2 is not enabled on the account. New uploads go to the D1 `files` table, capped at 1.5 MB; the browser
downscales images before upload. Videos over that size must be added by URL. The five old videos over 25 MiB are
served by a separate Pages project, `vibetv-media` (https://vibetv-media.pages.dev/v/<name>): each file is stored as
20 MiB pieces and a Pages Function joins them with HTTP Range support. It is deployed by hand from the local
`ops/media-site/` folder (not in git); see HANDOFF.md.